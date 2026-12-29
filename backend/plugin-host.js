'use strict';

const { fork } = require('child_process');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

class PluginHost extends EventEmitter {
    constructor(options = {}) {
        super();
        this.rootDir = options.rootDir || path.resolve(__dirname, '..');
        this.pluginDir = options.pluginDir || path.join(this.rootDir, 'plugins', 'modbus');
        this.configPath = options.configPath || path.join(this.pluginDir, 'config.json');
        this.child = null;
        this.config = null;
        this.stopping = false;
        this.restartTimer = null;
        this.restartTimes = [];
        this.lastExit = null;
    }

    loadConfig() {
        if (!fs.existsSync(this.configPath)) throw new Error(`Plugin config not found: ${this.configPath}`);
        const config = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        if (!config || typeof config !== 'object') throw new Error('Invalid Modbus plugin config');
        if (!Array.isArray(config.channels)) config.channels = [];
        if (!Array.isArray(config.mappings)) config.mappings = [];
        config.params = config.params && typeof config.params === 'object' ? config.params : {};
        this.config = config;
        return config;
    }

    async start() {
        this.stopping = false;
        this.config = this.loadConfig();
        if (!this.config.enabled) {
            this.emit('status', { state: 'disabled', message: 'Plugin disabled in config.json' });
            return false;
        }
        if (this.config.channels.length === 0) {
            this.emit('status', { state: 'configuration_error', message: 'Modbus plugin has no configured channels' });
            return false;
        }
        const entry = path.resolve(this.pluginDir, this.config.entry || 'driver/index.js');
        if (!fs.existsSync(entry)) throw new Error(`Modbus plugin entry not found: ${entry}`);
        const shimDir = path.join(this.rootDir, 'plugins', 'ih-plugin-api');
        // Pass the configured driver parameters and channels into the child process.
        // The IntraSCADA plugin API shim reads these values before the driver's
        // index.js calls params.get() and channels.get().
        const args = [JSON.stringify({
            pluginapi: shimDir,
            params: this.config.params,
            channels: this.config.channels
        })];
        this._spawn(entry, args);
        return true;
    }

    _spawn(entry, args) {
        const packagedNode = path.join(this.rootDir, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node');
        const child = fork(entry, args, {
            execPath: fs.existsSync(packagedNode) ? packagedNode : process.execPath,
            execArgv: [],
            cwd: path.dirname(entry),
            env: { ...process.env, SOFTPLC_PLUGIN_ID: 'modbus' },
            stdio: ['ignore', 'pipe', 'pipe', 'ipc']
        });
        this.child = child;
        this.emit('status', { state: 'starting', pid: child.pid });
        this._pipe(child.stdout, 'stdout');
        this._pipe(child.stderr, 'stderr');
        child.on('message', (message) => this._onMessage(message));
        child.on('error', (err) => this.emit('log', { level: 'error', message: `Plugin process error: ${err.message}` }));
        child.once('exit', (code, signal) => {
            if (this.child === child) this.child = null;
            this.lastExit = { code, signal, at: new Date().toISOString() };
            this.emit('status', { state: this.stopping ? 'stopped' : 'exited', code, signal });
            if (!this.stopping) this._scheduleRestart(entry, args);
        });
    }

    _pipe(stream, source) {
        if (!stream) return;
        let pending = '';
        stream.setEncoding('utf8');
        stream.on('data', chunk => {
            pending += chunk;
            const lines = pending.split(/\r?\n/);
            pending = lines.pop();
            for (const line of lines) if (line.trim()) this.emit('log', { level: source, message: line });
        });
        stream.on('end', () => {
            if (pending.trim()) this.emit('log', { level: source, message: pending });
        });
    }

    _onMessage(message) {
        if (!message || typeof message !== 'object') return;
        switch (message.type) {
            case 'softplc:data': this.emit('data', Array.isArray(message.data) ? message.data : []); break;
            case 'softplc:working': this.emit('status', { state: 'working' }); break;
            case 'softplc:log': this.emit('log', { level: message.level || 'info', message: message.message || '' }); break;
            case 'softplc:response': this.emit('response', message); break;
            case 'procinfo': this.emit('procinfo', message.data || {}); break;
            default: this.emit('message', message);
        }
    }

    _scheduleRestart(entry, args) {
        const policy = this.config && this.config.restart || {};
        const maxAttempts = Number.isInteger(policy.maxAttempts) ? policy.maxAttempts : 5;
        const windowMs = Number(policy.windowMs) || 60000;
        const baseDelayMs = Number(policy.baseDelayMs) || 1000;
        const now = Date.now();
        this.restartTimes = this.restartTimes.filter(t => now - t < windowMs);
        if (this.restartTimes.length >= maxAttempts) {
            this.emit('status', { state: 'failed', message: `Restart limit reached (${maxAttempts}/${windowMs}ms)` });
            return;
        }
        const attempt = this.restartTimes.length;
        this.restartTimes.push(now);
        const delay = Math.min(baseDelayMs * (2 ** attempt), 30000);
        this.emit('status', { state: 'restart_pending', attempt: attempt + 1, delayMs: delay });
        clearTimeout(this.restartTimer);
        this.restartTimer = setTimeout(() => {
            if (!this.stopping && !this.child) this._spawn(entry, args);
        }, delay);
        if (this.restartTimer.unref) this.restartTimer.unref();
    }

    sendAct(channelId, value) {
        if (!this.child || !this.child.connected) return false;
        const channel = (this.config.channels || []).find(c => String(c.id) === String(channelId));
        if (!channel) throw new Error(`Unknown Modbus channel id: ${channelId}`);
        this.child.send({ type: 'softplc:act', data: { data: [{ ...channel, value }] } });
        return true;
    }

    sendCommand(data) {
        if (!this.child || !this.child.connected) return false;
        this.child.send({ type: 'softplc:command', data });
        return true;
    }

    async stop() {
        this.stopping = true;
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
        const child = this.child;
        if (!child) return;
        await new Promise(resolve => {
            let settled = false;
            const done = () => { if (!settled) { settled = true; resolve(); } };
            child.once('exit', done);
            try { child.kill('SIGTERM'); } catch (_) { done(); }
            const timer = setTimeout(() => {
                if (child.exitCode === null && child.signalCode === null) {
                    try { child.kill('SIGKILL'); } catch (_) {}
                }
                done();
            }, 2500);
            if (timer.unref) timer.unref();
        });
        if (this.child === child) this.child = null;
    }

    getStatus() {
        return { running: Boolean(this.child && this.child.connected), pid: this.child && this.child.pid, lastExit: this.lastExit };
    }
}

module.exports = { PluginHost };
