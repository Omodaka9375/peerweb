import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const root = resolve('dist');
const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png'
};

createServer(async (request, response) => {
    try {
        const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
        const directSite = /^\/[a-f0-9]{40}\/?$/i.test(pathname);
        const filePath = directSite ? resolve(root, 'index.html') : resolve(root, `.${pathname}`);
        if (!filePath.startsWith(`${root}${sep}`) && filePath !== root) {
            response.writeHead(403).end();
            return;
        }
        const file = await stat(filePath).catch(() => null);
        const target = file?.isDirectory() ? resolve(filePath, 'index.html') : filePath;
        const body = await readFile(target);
        response.writeHead(200, {
            'Content-Type': mime[extname(target)] ?? 'application/octet-stream',
            'Cache-Control': 'no-cache'
        });
        response.end(body);
    } catch {
        response.writeHead(404).end('Not found');
    }
}).listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () =>
    console.log(`PeerWeb test server: http://127.0.0.1:${process.env.PORT ?? 4173}`)
);
