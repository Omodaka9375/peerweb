import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, 'og-image.png');
const WIDTH = 1200;
const HEIGHT = 630;
const PORT = 8177;
const DEBUG_PORT = 9341;

const chromeCandidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
].filter(Boolean);

const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
    console.error('No Chrome or Edge found. Set CHROME_PATH to the browser executable.');
    process.exit(1);
}

const mime = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
};

const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${PORT}`);
    const file = url.pathname === '/styles.css' ? join(ROOT, 'styles.css') : join(ROOT, 'scripts', 'og-template.html');
    if (!existsSync(file)) {
        response.writeHead(404);
        response.end('not found');
        return;
    }
    response.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' });
    response.end(await readFile(file));
});

await new Promise((resolveListen) => server.listen(PORT, '127.0.0.1', resolveListen));

const chrome = spawn(
    chromePath,
    [
        '--headless=new',
        `--remote-debugging-port=${DEBUG_PORT}`,
        `--window-size=${WIDTH},${HEIGHT}`,
        '--hide-scrollbars',
        '--no-first-run',
        '--user-data-dir=' + join(process.env.TEMP ?? process.env.TMPDIR ?? '/tmp', 'pw-chrome-profile-og'),
        'about:blank'
    ],
    { stdio: 'ignore' }
);

async function target() {
    for (let attempt = 0; attempt < 80; attempt += 1) {
        try {
            const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
            const list = await res.json();
            const page = list.find((item) => item.type === 'page');
            if (page) return page.webSocketDebuggerUrl;
        } catch {
            // browser still starting
        }
        await delay(250);
    }
    throw new Error('Chrome did not expose a debugging target');
}

let nextId = 1;
function send(ws, method, params = {}) {
    const id = nextId++;
    return new Promise((resolveSend, rejectSend) => {
        const onMessage = (event) => {
            const data = JSON.parse(event.data);
            if (data.id !== id) return;
            ws.removeEventListener('message', onMessage);
            if (data.error) rejectSend(new Error(JSON.stringify(data.error)));
            else resolveSend(data.result);
        };
        ws.addEventListener('message', onMessage);
        ws.send(JSON.stringify({ id, method, params }));
    });
}

const ws = new WebSocket(await target());
await new Promise((resolveOpen) => ws.addEventListener('open', resolveOpen));
await send(ws, 'Page.enable');
await send(ws, 'Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 1,
    mobile: false
});
await send(ws, 'Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
await delay(2500);

const shot = await send(ws, 'Page.captureScreenshot', { format: 'png' });
await writeFile(OUT, Buffer.from(shot.data, 'base64'));
console.log(`Saved ${OUT} (${WIDTH}x${HEIGHT})`);

ws.close();
chrome.kill();
server.close();
process.exit(0);
