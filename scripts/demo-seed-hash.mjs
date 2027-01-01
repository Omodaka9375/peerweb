// Compute the torrent info hash for a demo site directory.
// Usage: node scripts/demo-seed-hash.mjs <examples-directory> [seed-name]
// Prints the torrent info hash for a demo directory under examples/.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import WebTorrent from 'webtorrent';

const [directory, seedName] = process.argv.slice(2);
if (!directory) {
    console.error('Usage: node scripts/demo-seed-hash.mjs <examples-directory> [seed-name]');
    process.exit(1);
}

const root = join(process.cwd(), 'examples', directory);
const name = seedName || directory;

async function listFiles(dir) {
    const out = [];
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...(await listFiles(full)));
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

const files = await listFiles(root);
const input = await Promise.all(
    files.map(async (file) => {
        const buffer = await readFile(file);
        buffer.name = `${name}/${relative(root, file).split(sep).join('/')}`;
        return buffer;
    })
);
const total = input.reduce((sum, buffer) => sum + buffer.length, 0);

const client = new WebTorrent({ dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false, tracker: false });
const torrent = await new Promise((resolve, reject) => {
    const seeded = client.seed(input, { name, pieceLength: 16384, createdBy: 'PeerWeb', comment: 'PeerWeb demo' }, () =>
        resolve(seeded)
    );
    seeded.on('error', reject);
});
console.log(
    JSON.stringify(
        {
            name,
            directory,
            infoHash: torrent.infoHash,
            pieceLength: torrent.pieceLength,
            files: files.length,
            bytes: total
        },
        null,
        2
    )
);
await new Promise((resolve) => client.destroy(resolve));
process.exit(0);
