# PeerWeb

**Decentralized website hosting powered by WebTorrent.**

Current release: **v2.0.0**

[PeerWeb](https://peerweb.network/) allows people to publish static websites through peer-to-peer networks. Website files are shared as torrents and loaded directly from peers, without a central hosting server or hosting fees.

> **Availability requires peers.** A website remains available only while at least one peer is seeding it. Keep the publishing tab open to help share the site.

## Features

- Drag and drop website files, or choose a folder with the file picker.
- Create a torrent and share a PeerWeb URL or torrent info hash.
- Load websites by PeerWeb link, site code, or 40-character torrent info hash.
- Cache non-media sites in IndexedDB for faster repeat visits.
- Serve downloaded files through a service worker, including byte-range requests.
- See real-time download progress and peer statistics.
- Sanitize downloaded HTML and isolate each site from PeerWeb's origin.
- Add PeerWeb to a device home screen through the included web app manifest.
- Use a responsive interface on desktop and mobile devices.

## Quick start

### Host a website

1. Open [PeerWeb](https://peerweb.network/).
2. Drop website files onto the page, or select **Select folder**.
3. Make sure the folder contains `index.html` and all required assets.
4. PeerWeb creates the torrent and publishes the site automatically. Wait for the sharing link.
5. Keep the publishing tab open and seeding.
6. Share the displayed PeerWeb URL (or the site code under **Advanced: site code**).

### Load a website

1. Copy the PeerWeb link, the 40-character site code, or the torrent info hash.
2. Paste it into the **PeerWeb link or site code** field and select **Open site**.
3. Alternatively, open `https://peerweb.network/HASH` or `https://peerweb.network/?orc=HASH`, replacing `HASH` with the info hash.
4. Wait for peers to provide the files. The site must contain an `index.html` file.
5. Keep the PeerWeb tab open while viewing or using the site.

### Website requirements

Your website should:

- Contain static content, such as HTML, CSS, images, fonts, and other assets.
- Include `index.html` in the site's root directory.
- Use relative paths for internal resources.
- Avoid server-side processing and dynamic application backends.
- Run without same-origin access to PeerWeb data.

PeerWeb sanitizes downloaded HTML. Scripts are allowed to run, so single-page apps and games work, but the site runs inside a sandbox frame. In Chromium browsers that frame has an opaque origin, so scripts cannot read PeerWeb storage, cookies, IndexedDB or another site's data. Firefox and Safari cannot load a site through a service worker from an opaque origin, so there the frame is sandboxed but keeps the origin. Embedded frames, objects, embeds, frames, and `srcdoc` are removed.

## How it works

### Upload and seeding

1. PeerWeb packages the selected files with WebTorrent.
2. WebTorrent creates a torrent info hash that identifies the site.
3. The publishing browser seeds the files to other peers.
4. The generated PeerWeb URL is `https://peerweb.network/HASH`, with the info hash as the path. PeerWeb also accepts `?orc=HASH`.

### Downloading and display

1. A visitor opens a PeerWeb link or enters the site code.
2. WebTorrent discovers peers and downloads the website files.
3. The application reads each file buffer and sanitizes the HTML.
4. Internal resource URLs are rewritten to PeerWeb's site path.
5. The service worker serves files from `/peerweb-site/HASH/` and supports HTTP byte ranges.
6. Small non-media sites are cached in IndexedDB. Records expire after seven days.

Media-heavy sites and other resources above the cache threshold are loaded without being stored in the site cache.

### Demo seeds

The PeerWeb server can seed demo sites permanently, so a demo link opens even when no visitor tab is open. Each demo is listed in `examples/seeds.json` and its files live under `examples/<directory>`:

```json
{
    "seeds": [
        {
            "name": "chessblaster",
            "directory": "chessblaster",
            "infoHash": "b5677f18d75c3aebcdc68ad99d6585a04366626c",
            "pieceLength": 16384
        },
        {
            "name": "kolibrios",
            "directory": "kolibrios",
            "infoHash": "eeff18aeb3ffb4708b12b1a4c8a6b07737be47e7",
            "pieceLength": 16384
        },
        {
            "name": "codeeditor",
            "directory": "codeeditor",
            "infoHash": "4b562dc04c80afbf54aa7f5f41fa1119a64b8dc5",
            "pieceLength": 16384
        },
        {
            "name": "expressjs",
            "directory": "expressjs",
            "infoHash": "8e056d4b0e1c3932b0f8f6729152307eb9d99902",
            "pieceLength": 16384
        },
        {
            "name": "peerster",
            "directory": "peerster",
            "infoHash": "73f5cc3587af69e78ece122a0a9ec64d484cade3",
            "pieceLength": 16384
        }
    ]
}
```

`scripts/deploy-local.mjs` copies every listed demo to `the seed host`, installs `the seed service`, and adds its info hash to the tracker allowlist. The seeder runs `the demo seeder`, which seeds each demo through the local tracker (`ws://the local tracker`) and announces WebRTC candidates on UDP ports the seeder port range.

To add a demo:

1. Put the site in `examples/<directory>` with an `index.html` at the top.
2. Run `node scripts/demo-seed-hash.mjs <directory>` and copy the `infoHash` into `seeds.json`.
3. Add a link to the landing page (`index.html`) if it should be listed.
4. Run `python scripts/deploy-local.mjs`.

The torrent piece length must stay `16384` for demos, and file order is name-sorted, so the hash is stable between runs.

## Security model

Downloaded websites are untrusted. PeerWeb uses several isolation layers:

- DOMPurify sanitizes downloaded HTML when scripts are not in use; site pages are served through the service worker with a per-site Content-Security-Policy.
- Scripts run inside the sandbox frame (`allow-scripts`), while iframes, objects, embeds, frames, and `srcdoc` are removed.
- The site iframe omits `allow-same-origin` in Chromium, creating an opaque origin; Firefox and Safari add it because a service worker never serves opaque-origin frames there.
- PeerWeb storage, cookies, and application data are not shared with the site.
- Resource responses include `X-Content-Type-Options: nosniff`.
- Request paths are decoded and checked for directory traversal.

Only view sites from peers you trust. Do not enter passwords, personal information, private keys, or other sensitive data into a hosted site.

## Development setup

### Requirements

- Node.js 20 or newer. Node.js 22 is recommended.
- pnpm 10.
- A modern browser with service worker, ES module, IndexedDB, and WebTorrent support.

Install dependencies:

```sh
pnpm install
```

Start the development server and watch for changes:

```sh
pnpm run dev
```

Open `http://localhost:4173`. Using `localhost` or `127.0.0.1` provides a trustworthy context for service workers.

Run a production build:

```sh
pnpm run build
```

The generated site is written to `dist/`. You can serve that directory with any static HTTP server. The included `pnpm start` command also serves `dist/` on port 8000.

Run all checks:

```sh
pnpm run verify
```

Individual checks are available through:

```sh
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm run test
```

Unit tests use Vitest with happy-dom for the HTML tests.

## Project structure

```text
peerweb/
|-- index.html              Main application interface
|-- styles.css             Landing page and application styles
|-- manifest.json          Web application manifest
|-- og-image.png           Social sharing image
|-- package.json           Scripts and dependencies
|-- src/
|   |-- app.ts             Browser application and UI state
|   |-- torrent.ts         WebTorrent downloads, caching, and seeding
|   |-- html.ts            HTML sanitization and resource rewriting
|   |-- service-worker.ts  Resource serving and byte-range handling
|   |-- cache.ts           IndexedDB site cache
|   |-- config.ts          Thresholds, cache age, tracker URL
|   |-- logger.ts          Debug logger
|   |-- qr.ts              QR code SVG generation
|   |-- toast.ts           Toast notifications
|   |-- types.ts           Shared types
|   `-- utils.ts           Hash, path, content-type, and range utilities
|-- tests/unit/            Vitest unit tests
|-- scripts/
|   |-- build.mjs          Production and watch builds
|   |-- dev.mjs            Development server orchestration
|   |-- serve-dist.mjs     Local static-file server
|   |-- og-capture.mjs     OG image screenshot capture
|   |-- og-template.html   OG image layout
|   `-- demo-seed-hash.mjs Compute the info hash of a demo seed directory
|-- examples/              Example sites (static-site, single-file, chessblaster)
`-- dist/                   Production output
```

TypeScript is strict for application and worker code. esbuild produces browser bundles, with the required browser polyfills for WebTorrent.

## Browser support

PeerWeb targets current versions of Chrome, Edge, Firefox, and Safari with:

- ES modules
- Service workers
- IndexedDB
- WebTorrent browser support
- Secure-context support through HTTPS or localhost

Internet Explorer is not supported.

Service workers are required for normal site display. If your browser reports that service workers are unavailable, open PeerWeb through `localhost` or HTTPS and check that your browser allows service workers.

## Troubleshooting

### Site is incomplete

Make sure at least one seeding peer is online. Wait for the complete torrent to download, then retry. If a required file cannot be read, the application reports the affected files.

### This torrent does not contain an index.html file

When loading, the torrent has no `index.html` in its root. When publishing, PeerWeb reports `The selected files must contain index.html.`

Select a website folder that contains `index.html` in its root directory and create a new torrent.

### Service workers are unavailable

Use `http://localhost:4173` for local development instead of an insecure non-local address. For a remote deployment, use HTTPS.

### A website looks outdated

Select **Clear cache** to remove all cached sites, then load the site again from the peers.

### A website script fails

Site scripts run inside a sandbox frame. Embedded iframes, objects and embeds are removed, and the site's own Content-Security-Policy is relaxed for local assets only. Cross-origin network calls that require credentials or cookies will fail by design. In Firefox the frame keeps the origin, so page scripts share that origin but still cannot read PeerWeb's own storage unless the browser treats it as the same origin.

### Offline access

A cached site is read from IndexedDB on later visits instead of the peers. The PeerWeb page itself still has to load first, so offline use depends on the browser having the app files cached. A new site still requires peers and an initial successful download.

## Contributing

Contributions are welcome. Use the [GitHub issue tracker](https://github.com/Omodaka9375/peerweb/issues) to report bugs or suggest features.

When submitting a pull request:

1. Fork the repository.
2. Create a feature branch.
3. Make focused changes and add tests where appropriate.
4. Run `pnpm run verify`.
5. Describe the problem, solution, and testing performed.

Please include browser and operating system details when reporting browser-specific issues.

## Frequently asked questions

**How long do sites stay available?**
Sites remain available as long as at least one peer is seeding them. Browser-based seeding stops when the publishing tab closes.

**Can I update my website?**
Yes. Publish the updated files as a new torrent and share the new info hash.

**Is there a file size limit?**
Publishing a site above 50 MB shows a warning, and above 512 MB PeerWeb refuses to publish. Small text assets are kept in memory; media files and assets over 2 MB are streamed from the torrent on demand and served in byte-range chunks of up to 4 MB. On phones, sites above 25 MB show a memory warning before loading, and sites above 200 MB warn on desktop.

**Can I use a custom domain?**
Yes. Deploy PeerWeb on your own domain, update the tracker URL in `src/config.ts`, and allow your origin in the tracker's `origin allowlist` if you run your own tracker. Service workers and secure contexts require HTTPS in production.

**Does PeerWeb use a central hosting server?**
The application is served as static files, but the website content is shared directly through WebTorrent peers rather than a central website host.

## License

PeerWeb is licensed under the Apache License 2.0. See [LICENSE](LICENSE) for details.

## Acknowledgments

- [WebTorrent](https://webtorrent.io/) for browser-based BitTorrent support.
- [DOMPurify](https://github.com/cure53/DOMPurify) for HTML sanitization.
- The BitTorrent protocol for peer-to-peer file sharing.
- Browser service workers for local resource serving.
