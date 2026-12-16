'use strict';

const { fork } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const API_VERSION = 1;
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

function isInside(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative !== '' && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
}

function validateManifest(manifest, pluginDir) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('plugin.json must contain an object');
    const id = String(manifest.id || '').trim();
    if (!ID_RE.test(id)) throw new Error('Plugin id must match /^[a-z0-9][a-z0-9._-]{1,63}$/');
    if (!String(manifest.name || '').trim()) throw new Error('Plugin manifest requires name');
    if (!String(manifest.version || '').trim()) throw new Error('Plugin manifest requires version');
    if (Number(manifest.apiVersion) !== API_VERSION) throw new Error(`Unsupported Plugin API version: ${manifest.apiVersion}; expected ${API_VERSION}`);
    const entry = String(manifest.entry || 'index.js');
    const entryPath = path.resolve(pluginDir, entry);
    if (!isInside(pluginDir, entryPath) || !fs.existsSync(entryPath)) throw new Error(`Plugin entry is missing or outside package: ${entry}`);
    const realRoot = fs.realpathSync(pluginDir);
    const realEntry = fs.realpathSync(entryPath);
    if (!isInside(realRoot, realEntry) || !fs.statSync(realEntry).isFile()) throw new Error(`Plugin entry resolves outside package or is not a file: ${entry}`);
    const channels = Array.isArray(manifest.channels) ? manifest.channels : [];
    for (const channel of channels) {
        if (!channel || channel.id === undefined || channel.id === null) throw new Error('Every manifest channel requires an id');
    }
    return { ...manifest, id, entry, channels };
}

class PluginManager extends EventEmitter {
    constructor(options = {}) {
        super();
        this.pluginDir = path.resolve(options.pluginDir || path.join(process.cwd(), 'plugins'));
        this.configDir = path.resolve(options.configDir || path.join(process.cwd(), 'config', 'plugins'));
        this.runtimePath = options.runtimePath || null;
        this.appRoot = options.appRoot || process.cwd();
        this.plugins = new Map();
        this.channels = new Map();
        this.stopping = false;
        fs.mkdirSync(this.pluginDir, { recursive: true });
        fs.mkdirSync(this.configDir, { recursive: true });
        this.refreshCatalog();
    }

    _configPath(id) { return path.join(this.configDir, `${id}.json`); }
    _readConfig(id, manifest) {
        let saved = {};
        try { saved = JSON.parse(fs.readFileSync(this._configPath(id), 'utf8')); } catch (_) {}
        return { enabled: manifest.enabled !== false, ...(manifest.defaultConfig || {}), ...(saved && typeof saved === 'object' ? saved : {}) };
    }

    discover() {
        const found = [];
        for (const entry of fs.readdirSync(this.pluginDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
            const dir = path.join(this.pluginDir, entry.name);
            const manifestPath = path.join(dir, 'plugin.json');
            if (!fs.existsSync(manifestPath)) continue;
            try {
                const manifest = validateManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8')), dir);
                if (manifest.id !== entry.name) throw new Error(`Directory name must match manifest id '${manifest.id}'`);
                found.push({ manifest, dir });
            } catch (error) {
                found.push({ error: error.message, id: entry.name, dir });
            }
        }
        return found;
    }

    list() {
        const discovered = this.discover();
        return discovered.map(item => {
            if (item.error) return { id: item.id, state: 'invalid', error: item.error };
            const runtime = this.plugins.get(item.manifest.id);
            return {
                id: item.manifest.id, name: item.manifest.name, version: item.manifest.version,
                description: item.manifest.description || '', apiVersion: item.manifest.apiVersion,
                enabled: this._readConfig(item.manifest.id, item.manifest).enabled !== false,
                state: runtime ? runtime.state : 'stopped', pid: runtime && runtime.child ? runtime.child.pid : null,
                channels: (runtime && runtime.channels) || item.manifest.channels || [],
                error: runtime && runtime.error || null
            };
        });
    }

    refreshCatalog() {
        for (const item of this.discover()) {
            if (!item.manifest) continue;
            const runtime = this.plugins.get(item.manifest.id);
            this._setChannels(item.manifest.id, runtime ? runtime.channels : item.manifest.channels);
        }
        return this.getChannels();
    }

    getChannels() { return [...this.channels.values()]; }

    async startAll() {
        this.stopping = false;
        const results = [];
        for (const item of this.discover()) {
            if (item.error) { this.emit('log', { level: 'error', pluginId: item.id, message: item.error }); continue; }
            const config = this._readConfig(item.manifest.id, item.manifest);
            if (config.enabled === false) continue;
            try { await this.startPlugin(item.manifest.id); results.push(item.manifest.id); }
            catch (error) { this.emit('log', { level: 'error', pluginId: item.manifest.id, message: error.message }); }
        }
        return results;
    }

    async startPlugin(id) {
        if (this.plugins.get(id)?.child) return true;
        const item = this.discover().find(x => x.manifest && x.manifest.id === id);
        if (!item) throw new Error(`Plugin '${id}' is not installed or has an invalid manifest`);
        const manifest = item.manifest;
        const config = this._readConfig(id, manifest);
        const entry = path.resolve(item.dir, manifest.entry);
        const previous = this.plugins.get(id);
        const runtime = { id, manifest, dir: item.dir, config, child: null, state: 'starting', channels: manifest.channels || [], restartCount: previous ? previous.restartCount : 0, restartTimer: null, handshakeTimer: null, stopping: false, error: null };
        this.plugins.set(id, runtime);
        this._setChannels(id, runtime.channels);
        const child = fork(entry, [], {
            execPath: this.runtimePath && fs.existsSync(this.runtimePath) ? this.runtimePath : process.execPath,
            execArgv: [], cwd: item.dir,
            env: { ...process.env, SOFTPLC_PLUGIN_ID: id, SOFTPLC_PLUGIN_API_VERSION: String(API_VERSION) },
            stdio: ['ignore', 'pipe', 'pipe', 'ipc']
        });
        runtime.child = child;
        runtime.state = 'starting';
        runtime.handshakeTimer = setTimeout(() => {
            if (runtime.child === child && runtime.state === 'starting') {
                runtime.state = 'handshake_timeout'; runtime.error = 'Plugin did not complete IPC handshake within 10 seconds';
                this.emit('status', this._status(runtime));
                try { child.kill('SIGTERM'); } catch (_) {}
            }
        }, 10000);
        if (runtime.handshakeTimer.unref) runtime.handshakeTimer.unref();
        this._pipe(child.stdout, id, 'stdout'); this._pipe(child.stderr, id, 'stderr');
        child.on('message', message => this._onMessage(runtime, message));
        child.on('error', error => { runtime.error = error.message; this.emit('log', { level: 'error', pluginId: id, message: error.message }); });
        child.once('exit', (code, signal) => {
            if (runtime.child === child) runtime.child = null;
            const previousState = runtime.state;
            const previousError = runtime.error;
            runtime.state = runtime.stopping || this.stopping ? 'stopped'
                : ['api_mismatch', 'handshake_timeout'].includes(previousState) ? previousState : 'crashed';
            runtime.error = ['api_mismatch', 'handshake_timeout'].includes(previousState)
                ? previousError : code === 0 ? null : `Process exited (code=${code}, signal=${signal || 'none'})`;
            this.emit('status', this._status(runtime));
            if (!runtime.stopping && !this.stopping && !['api_mismatch', 'handshake_timeout'].includes(previousState) && runtime.config.autoRestart !== false) this._scheduleRestart(runtime);
        });
        this._send(runtime, { type: 'softplc:configure', apiVersion: API_VERSION, pluginId: id, config });
        this.emit('status', this._status(runtime));
        return true;
    }

    _pipe(stream, id, source) {
        if (!stream) return;
        let pending = ''; stream.setEncoding('utf8');
        stream.on('data', chunk => { pending += chunk; const lines = pending.split(/\r?\n/); pending = lines.pop(); for (const line of lines) if (line.trim()) this.emit('log', { level: source, pluginId: id, message: line }); });
        stream.on('end', () => { if (pending.trim()) this.emit('log', { level: source, pluginId: id, message: pending }); });
    }

    _onMessage(runtime, message) {
        if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
        const id = runtime.id;
        switch (message.type) {
            case 'softplc:hello':
                clearTimeout(runtime.handshakeTimer); runtime.handshakeTimer = null;
                if (Number(message.apiVersion) !== API_VERSION) { runtime.error = `Plugin API mismatch: ${message.apiVersion}`; runtime.state = 'api_mismatch'; this.emit('status', this._status(runtime)); try { runtime.child?.kill('SIGTERM'); } catch (_) {} break; }
                runtime.state = 'ready'; this._send(runtime, { type: 'softplc:host', apiVersion: API_VERSION, pluginId: id });
                this.emit('status', this._status(runtime)); break;
            case 'softplc:ready': clearTimeout(runtime.handshakeTimer); runtime.handshakeTimer = null; runtime.state = 'ready'; this.emit('status', this._status(runtime)); break;
            case 'io:channels':
                runtime.channels = Array.isArray(message.channels) ? message.channels.filter(c => c && c.id !== undefined).map(c => ({ ...c, localId: String(c.id), id: `${id}:${String(c.id)}`, pluginId: id })) : [];
                this._setChannels(id, runtime.channels); this.emit('channels', this.getChannels()); break;
            case 'io:input': {
                const items = (Array.isArray(message.items) ? message.items : []).filter(item => item && (item.id !== undefined || item.channelId !== undefined)).map(item => { const localId = String(item.id !== undefined ? item.id : item.channelId); const globalId = localId.startsWith(`${id}:`) ? localId : `${id}:${localId}`; return { ...item, id: globalId, localId: localId.startsWith(`${id}:`) ? localId.slice(id.length + 1) : localId, pluginId: id };  });
                this.emit('data', { pluginId: id, items });
                this.emit('input', { pluginId: id, items }); break;
            }
            case 'plugin:log': this.emit('log', { level: message.level || 'info', pluginId: id, message: String(message.message || '') }); break;
            case 'plugin:status': runtime.state = String(message.state || 'working'); runtime.error = message.error || null; this.emit('status', this._status(runtime)); break;
            case 'plugin:response': this.emit('response', { pluginId: id, requestId: message.requestId, payload: message.payload, error: message.error }); break;
            default: this.emit('message', { pluginId: id, ...message });
        }
    }

    _setChannels(pluginId, channels) {
        for (const [key, value] of this.channels) if (value.pluginId === pluginId) this.channels.delete(key);
        for (const channel of channels || []) {
            const localId = String(channel.localId !== undefined ? channel.localId : channel.id);
            const exposedId = String(channel.id).startsWith(`${pluginId}:`) ? String(channel.id) : `${pluginId}:${localId}`;
            this.channels.set(exposedId, { ...channel, id: exposedId, localId, pluginId });
        }
    }

    _send(runtime, message) {
        if (!runtime.child || !runtime.child.connected) return false;
        try { runtime.child.send(message); return true; } catch (_) { return false; }
    }

    sendAct(channelId, value) {
        const channel = this.channels.get(String(channelId));
        if (!channel) throw new Error(`Unknown plugin channel id: ${channelId}`);
        const runtime = this.plugins.get(channel.pluginId);
        return this._send(runtime, { type: 'io:output', items: [{ ...channel, id: channel.localId, channelId: channel.localId, value }] });
    }

    sendCommand(pluginId, command, payload = {}, requestId = undefined) {
        const runtime = this.plugins.get(pluginId);
        if (!runtime) throw new Error(`Plugin '${pluginId}' is not running`);
        return this._send(runtime, { type: 'plugin:command', command, payload, requestId });
    }

    async setEnabled(id, enabled) {
        const item = this.discover().find(x => x.manifest && x.manifest.id === id);
        if (!item) throw new Error(`Plugin '${id}' is not installed`);
        const config = this._readConfig(id, item.manifest); config.enabled = Boolean(enabled);
        this._writeConfig(id, config);
        if (enabled) await this.startPlugin(id); else await this.stopPlugin(id);
        return this.list().find(x => x.id === id);
    }

    _writeConfig(id, config) {
        const file = this._configPath(id); fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.tmp`; fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n'); fs.renameSync(temp, file);
    }

    async stopPlugin(id) {
        const runtime = this.plugins.get(id); if (!runtime) return;
        runtime.stopping = true; clearTimeout(runtime.restartTimer); clearTimeout(runtime.handshakeTimer);
        const child = runtime.child;
        if (!child) { runtime.state = 'stopped'; return; }
        this._send(runtime, { type: 'softplc:shutdown', reason: 'host-stop' });
        await new Promise(resolve => {
            let done = false; const finish = () => { if (!done) { done = true; resolve(); } };
            child.once('exit', finish);
            const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { try { child.kill('SIGTERM'); } catch (_) {} } finish(); }, 1800);
            if (timer.unref) timer.unref();
        });
        if (runtime.child === child) runtime.child = null;
        runtime.state = 'stopped'; this.emit('status', this._status(runtime));
    }

    _scheduleRestart(runtime) {
        const max = Number.isInteger(runtime.config.maxRestarts) ? runtime.config.maxRestarts : 5;
        if (runtime.restartCount >= max) { runtime.state = 'failed'; runtime.error = `Restart limit reached (${max})`; this.emit('status', this._status(runtime)); return; }
        const delayMs = Math.min(1000 * (2 ** runtime.restartCount++), 30000);
        runtime.state = 'restart_pending'; this.emit('status', { ...this._status(runtime), delayMs });
        runtime.restartTimer = setTimeout(() => { if (!runtime.stopping && !this.stopping) this.startPlugin(runtime.id).catch(error => { runtime.error = error.message; }); }, delayMs);
        if (runtime.restartTimer.unref) runtime.restartTimer.unref();
    }

    _status(runtime) { return { id: runtime.id, state: runtime.state, pid: runtime.child && runtime.child.pid || null, error: runtime.error || null, channelCount: runtime.channels.length }; }

    async installArchive(base64) {
        if (typeof base64 !== 'string' || base64.length < 16 || base64.length > 50 * 1024 * 1024) throw new Error('Invalid plugin archive payload');
        const AdmZip = require('adm-zip');
        const zip = new AdmZip(Buffer.from(base64, 'base64'));
        const entries = zip.getEntries();
        const stagingRoot = path.join(this.pluginDir, `.install-${process.pid}-${Date.now()}`);
        fs.mkdirSync(stagingRoot, { recursive: true });
        try {
            if (entries.length > 2000) throw new Error('Plugin archive contains too many entries (maximum 2000)');
            let expandedBytes = 0;
            for (const entry of entries) {
                const name = String(entry.entryName || '').replace(/\\/g, '/');
                if (!name || name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.split('/').includes('..')) throw new Error(`Unsafe path in plugin archive: ${name}`);
                const target = path.resolve(stagingRoot, name);
                if (target !== stagingRoot && !isInside(stagingRoot, target)) throw new Error(`Unsafe path in plugin archive: ${name}`);
                if (entry.isDirectory) fs.mkdirSync(target, { recursive: true });
                else { const data = entry.getData(); expandedBytes += data.length; if (expandedBytes > 200 * 1024 * 1024) throw new Error('Expanded plugin package exceeds 200 MB'); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, data); }
            }
            let packageRoot = stagingRoot;
            if (!fs.existsSync(path.join(packageRoot, 'plugin.json'))) {
                const dirs = fs.readdirSync(stagingRoot, { withFileTypes: true }).filter(x => x.isDirectory());
                if (dirs.length === 1 && fs.existsSync(path.join(stagingRoot, dirs[0].name, 'plugin.json'))) packageRoot = path.join(stagingRoot, dirs[0].name);
            }
            const manifest = validateManifest(JSON.parse(fs.readFileSync(path.join(packageRoot, 'plugin.json'), 'utf8')), packageRoot);
            const destination = path.join(this.pluginDir, manifest.id);
            if (fs.existsSync(destination)) throw new Error(`Plugin '${manifest.id}' is already installed`);
            fs.renameSync(packageRoot, destination);
            this._writeConfig(manifest.id, { ...(manifest.defaultConfig || {}), enabled: false });
            return { id: manifest.id, name: manifest.name, version: manifest.version, state: 'installed', enabled: false };
        } finally { fs.rmSync(stagingRoot, { recursive: true, force: true }); }
    }

    async uninstall(id) {
        await this.stopPlugin(id);
        const dir = path.join(this.pluginDir, id);
        if (!isInside(this.pluginDir, dir) || !fs.existsSync(path.join(dir, 'plugin.json'))) throw new Error(`Plugin '${id}' is not installed`);
        fs.rmSync(dir, { recursive: true, force: true });
        this._setChannels(id, []); this.plugins.delete(id);
        return true;
    }

    async stopAll() {
        this.stopping = true;
        await Promise.all([...this.plugins.keys()].map(id => this.stopPlugin(id)));
    }
}

module.exports = { PluginManager, validateManifest, API_VERSION };
