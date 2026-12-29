'use strict';

const { spawn, execFile } = require('child_process');
const net = require('net');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { getPaths } = require('./backend/platform-manager');

const paths = getPaths({ appRoot: process.env.SOFTPLC_APP_ROOT || __dirname });
const settingsFile = paths.settingsFile;
let settings = {};
try { settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch (_) {}
const port = Number(process.env.PORT || settings.httpPort || 3002);
const host = process.env.SOFTPLC_HOST || '127.0.0.1';
const runtimeNode = process.env.SOFTPLC_NODE_BINARY || process.execPath;
const serverFile = path.join(paths.appRoot, 'server.js');

function waitForServer(timeoutMs = 30000) {
    const started = Date.now();
    return new Promise((resolve, reject) => {
        const probe = () => {
            const socket = net.connect(port, host);
            socket.once('connect', () => { socket.destroy(); resolve(); });
            socket.once('error', () => {
                socket.destroy();
                if (Date.now() - started > timeoutMs) return reject(new Error(`SoftPLC не запустил HTTP сервер на ${host}:${port}`));
                setTimeout(probe, 250);
            });
        };
        probe();
    });
}

function openBrowser(url) {
    if (process.env.SOFTPLC_NO_BROWSER === '1') return;
    let command, args;
    if (process.platform === 'win32') { command = 'cmd'; args = ['/c', 'start', '', url]; }
    else if (process.platform === 'darwin') { command = 'open'; args = [url]; }
    else { command = 'xdg-open'; args = [url]; }
    execFile(command, args, { windowsHide: true }, () => {});
}

const child = spawn(runtimeNode, [serverFile], {
    cwd: paths.appRoot,
    env: { ...process.env, SOFTPLC_APP_ROOT: paths.appRoot },
    stdio: 'inherit',
    windowsHide: true
});
child.once('error', err => { console.error('[SoftPLC Launcher]', err.message); process.exitCode = 1; });
child.once('exit', (code, signal) => { if (signal) process.kill(process.pid, signal); else process.exitCode = code || 0; });

waitForServer().then(() => openBrowser(`http://${host}:${port}`)).catch(err => {
    console.error('[SoftPLC Launcher]', err.message);
    try { child.kill(); } catch (_) {}
    process.exitCode = 1;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { if (!child.killed) child.kill(signal); });
}
