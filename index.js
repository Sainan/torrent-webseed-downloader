import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import parseTorrent from "parse-torrent";

if (process.argv.length != 3)
{
	console.log(`Syntax: node index.js <torrent-file>`);
	process.exit(1);
}

const torrent = await parseTorrent(fs.readFileSync(process.argv[2]));
//fs.writeFileSync(`${process.argv[2]}.json`, JSON.stringify(torrent, null, 2));

// === Download from webseed ===

if (!torrent.urlList?.length)
{
	console.log(`Error: Torrent has no webseeds.`);
	process.exit(2);
}

async function downloadFile(url, outputPath)
{
	const response = await fetch(url);
	if (!response.ok)
	{
		throw new Error(`Download failed: ${response.status} ${response.statusText}`);
	}
	const fh = fs.createWriteStream(outputPath);
	await pipeline(response.body, fh);
	fh.close();
}

for (const file of torrent.files)
{
	const filepath = file.path.split("\\").join("/");
	if (!fs.existsSync(filepath))
	{
		console.log(`Downloading ${filepath}...`);
		fs.mkdirSync(path.resolve(filepath, ".."), { recursive: true });
		await downloadFile(torrent.files.length != 1 ? new URL(filepath, torrent.urlList[0]) : torrent.urlList[0], filepath);
	}
}

// === Verify files on disk match .torrent ===

function getPiece(pieceIndex)
{
	const start = pieceIndex * torrent.pieceLength;
	const end = start + torrent.pieceLength;

	const buffers = [];
	const sources = [];

	for (const file of torrent.files)
	{
		const fileStart = file.offset;
		const fileEnd = file.offset + file.length;

		if (end <= fileStart || start >= fileEnd) continue;

		const readStart = Math.max(start, fileStart);
		const readEnd = Math.min(end, fileEnd);

		const fileOffset = readStart - fileStart;
		const length = readEnd - readStart;

		const fd = fs.openSync(file.path, "r");
		const buffer = Buffer.alloc(length);

		fs.readSync(fd, buffer, 0, length, fileOffset);
		fs.closeSync(fd);

		buffers.push(buffer);

		sources.push({
			path: file.path,
			start: fileOffset,
			end: fileOffset + length
		});
	}

	return {
		data: Buffer.concat(buffers),
		sources
	};
}

console.log(`Verifying checksums...`);
for (let i = 0; i != torrent.pieces.length; ++i)
{
	const { data, sources } = getPiece(i);
	const hash = crypto.createHash("sha1").update(data).digest("hex");
	if (hash !== torrent.pieces[i])
	{
		console.log(`Corrupt piece ${i}`);
		console.log(`- Expected: ${torrent.pieces[i]}`);
		console.log(`- Got:      ${hash}`);
		console.log("- Affected files:");
		for (const src of sources)
		{
			console.log(`  - ${src.path} [${src.start}-${src.end}]`);
		}
	}
}

console.log(`All done.`);
