import { spawn } from 'node:child_process';

const child = spawn(process.execPath, ['scripts/build.mjs', '--watch'], { stdio: 'inherit' });
const server = spawn(process.execPath, ['scripts/serve-dist.mjs'], { stdio: 'inherit' });
const stop = () => {
    child.kill();
    server.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => {
    if (code) process.exitCode = code;
    server.kill();
});
server.on('exit', () => child.kill());
