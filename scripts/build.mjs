import { build, context } from 'esbuild';
import { polyfillNode } from 'esbuild-plugin-polyfill-node';
import { cp, mkdir, rm, readFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
const evalPolyfillPattern = 'Function("return function*() {}")()';
const cspSafePolyfills = {
    name: 'csp-safe-polyfills',
    setup(build) {
        build.onLoad({ filter: /[\\/]nodelibs[\\/].*\.js$/ }, async (args) => {
            const source = await readFile(args.path, 'utf8');
            if (!source.includes(evalPolyfillPattern)) return undefined;
            return {
                contents: source.replaceAll(evalPolyfillPattern, '(function*(){}).constructor'),
                loader: 'js'
            };
        });
    }
};
const appPolyfills = polyfillNode({
    globals: { global: true, buffer: true, process: true },
    polyfills: {
        fs: 'empty',
        net: 'empty',
        tls: 'empty',
        dns: 'empty',
        dgram: 'empty',
        cluster: 'empty',
        repl: 'empty',
        crypto: 'empty'
    }
});
const common = {
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: ['chrome100', 'firefox100', 'safari15', 'edge100'],
    mainFields: ['browser', 'module', 'main'],
    minify: !watch,
    sourcemap: watch,
    legalComments: 'eof',
    logLevel: 'info',
    define: {
        global: 'globalThis',
        'process.browser': 'true',
        'process.env.NODE_ENV': '"production"'
    }
};
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await Promise.all([
    cp('index.html', 'dist/index.html', { force: true }),
    cp('styles.css', 'dist/styles.css'),
    cp('manifest.json', 'dist/manifest.json'),
    cp('og-image.png', 'dist/og-image.png'),
    cp('favicon.ico', 'dist/favicon.ico'),
    cp('favicon-32.png', 'dist/favicon-32.png'),
    cp('apple-touch-icon.png', 'dist/apple-touch-icon.png'),
    cp('icon-192.png', 'dist/icon-192.png'),
    cp('icon-512.png', 'dist/icon-512.png'),
    cp('assets/logo/peerweb-mark.svg', 'dist/logo.svg'),
    cp('assets/logo/peerweb-mark-glyph.svg', 'dist/logo-glyph.svg')
]);

const appOptions = {
    ...common,
    plugins: [cspSafePolyfills, appPolyfills],
    entryPoints: ['src/app.ts'],
    outfile: 'dist/app.js'
};
const workerOptions = {
    ...common,
    entryPoints: ['src/service-worker.ts'],
    outfile: 'dist/peerweb-sw.js'
};

if (watch) {
    const [app, worker] = await Promise.all([context(appOptions), context(workerOptions)]);
    await Promise.all([app.watch(), worker.watch()]);
    console.log('Watching PeerWeb source files...');
} else {
    const result = await build({ ...appOptions, metafile: true });
    await build(workerOptions);
    const bytes = Object.values(result.metafile.outputs)[0]?.bytes ?? 0;
    console.log(`Built PeerWeb (${(bytes / 1024).toFixed(1)} KB app bundle)`);
}
