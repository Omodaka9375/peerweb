# PeerWeb

**Decentralized website hosting powered by WebTorrent.**

[PeerWeb](https://peerweb.network/) allows people to publish static websites through peer-to-peer networks. Website files are shared as torrents and loaded directly from peers, without a central hosting server or hosting fees.

> **Availability requires peers.** A website remains available only while at least one peer is seeding it. Keep the publishing tab open to help share the site.

## Features

- Drag and drop a website folder, or choose a folder with the file picker.
- Create a torrent and share a PeerWeb URL or torrent info hash.
- Load websites by entering a 40-character torrent info hash.
- Cache non-media sites in IndexedDB for faster repeat visits.
- Serve downloaded files through a service worker, including byte-range requests.
- See real-time download progress and peer statistics.
- Sanitize downloaded HTML and isolate each site from PeerWeb's origin.
- Use PeerWeb as an installable Progressive Web App.
- Use a responsive interface on desktop and mobile devices.

## Quick start

### Host a website

1. Open [PeerWeb](https://peerweb.network/).
2. Drop a website folder onto the page, or select **Select folder**.
3. Make sure the folder contains `index.html` and all required assets.
4. Choose **Create Torrent** and wait for the sharing URL.
5. Keep the publishing tab open and seeding.
6. Share the displayed PeerWeb URL and torrent info hash.

### Load a website

1. Copy a 40-character hexadecimal torrent info hash.
2. Paste it into the **Torrent info hash** field and select **Load site**.
3. Alternatively, open `https://peerweb.network/?orc=HASH`, replacing `HASH` with the info hash.
4. Wait for peers to provide the files. The site must contain an `index.html` file.
5. Keep the PeerWeb tab open while viewing or using the site.

### Website requirements

Your website should:

- Contain static content, such as HTML, CSS, images, fonts, and other assets.
- Include `index.html` in the site's root directory.
- Use relative paths for internal resources.
- Avoid server-side processing and dynamic application backends.
- Work without embedded scripts or same-origin access to PeerWeb data.

PeerWeb sanitizes downloaded HTML and removes script elements, iframes, embedded objects, and unsafe attributes. Interactive sites that depend on custom JavaScript may not work as intended.

## How it works

### Upload and seeding

1. PeerWeb packages the selected files with WebTorrent.
2. WebTorrent creates a torrent info hash that identifies the site.
3. The publishing browser seeds the files to other peers.
4. The generated PeerWeb URL contains the info hash in an `orc` query parameter.

### Downloading and display

1. A visitor enters the torrent info hash.
2. WebTorrent discovers peers and downloads the website files.
3. The application reads each file buffer and sanitizes the HTML.
4. Internal resource URLs are rewritten to PeerWeb's site path.
5. The service worker serves files from `/peerweb-site/HASH/` and supports HTTP byte ranges.
6. Small non-media sites are cached in IndexedDB. Records expire after seven days.

Media-heavy sites and other resources above the cache threshold are loaded without being stored in the site cache.

## Security model

Downloaded websites are untrusted. PeerWeb uses several isolation layers:

- DOMPurify sanitizes downloaded HTML.
- Script elements, iframes, objects, embeds, frames, and `srcdoc` are removed.
- The site iframe omits `allow-same-origin`, creating an opaque origin.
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

Unit tests use Vitest and happy-dom. Browser smoke checks cover the production bundle in Browserr.

## Project structure

```text
peerweb/
|-- index.html              Main application interface
|-- styles.css             Landing page and application styles
|-- manifest.json          Web application manifest
|-- package.json           Scripts and dependencies
|-- src/
|   |-- app.ts             Browser application and UI state
|   |-- torrent.ts         WebTorrent downloads, caching, and seeding
|   |-- html.ts            HTML sanitization and resource rewriting
|   |-- service-worker.ts  Resource serving and byte-range handling
|   |-- cache.ts           IndexedDB site cache
|   |-- utils.ts           Hash, path, content-type, and range utilities
|-- tests/unit/            Vitest unit tests
|-- scripts/
|   |-- build.mjs          Production and watch builds
|   |-- dev.mjs            Development server orchestration
|   `-- serve-dist.mjs     Local static-file server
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

Select a website folder that contains `index.html` in its root directory and create a new torrent.

### Service workers are unavailable

Use `http://localhost:4173` for local development instead of an insecure non-local address. For a remote deployment, use HTTPS.

### A website looks outdated

Open **Clear cache**, remove the cached site, and load it again from the peers.

### The website has no interactivity

Downloaded script elements and embedded documents are intentionally removed. Use static HTML and CSS, or host interactive applications separately.

### Offline access

A site already stored in the cache may be available offline when its service worker is active. A new site still requires peers and an initial successful download.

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
There is no application-enforced size limit for downloads, but large sites may load slowly or depend on better peer availability.

**Can I use a custom domain?**
Yes. Deploy PeerWeb on your own domain. Service workers and secure contexts require HTTPS in production.

**Does PeerWeb use a central hosting server?**
The application is served as static files, but the website content is shared directly through WebTorrent peers rather than a central website host.

## License

PeerWeb is licensed under the Apache License 2.0. See [LICENSE](LICENSE) for details.

## Acknowledgments

- [WebTorrent](https://webtorrent.io/) for browser-based BitTorrent support.
- [DOMPurify](https://github.com/cure-53/DOMPurify) for HTML sanitization.
- The BitTorrent protocol for peer-to-peer file sharing.
- Browser service workers for local resource serving.
