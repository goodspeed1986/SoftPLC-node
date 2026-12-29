'use strict';

const { fork, spawn } = require('node:child_process');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const API_VERSION = 1;
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

function isInside(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative !== '' && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
}
function safeJson(file, fallback = {}) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function serialPortOptions() {
    if (process.platform === 'win32') return Array.from({ length: 32 }, (_, i) => ({ id: `COM${i + 1}`, title: `COM${i + 1}` }));
    try {
        return fs.readdirSync('/dev')
            .filter(name => /^(?:tty(?:USB|ACM|AMA|S|\.|\.usb)|cu\.)/.test(name))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
            .map(name => ({ id: `/dev/${name}`, title: `/dev/${name}` }));
    } catch (_) { return []; }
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
    const realRoot = fs.realpathSync(pluginDir), realEntry = fs.realpathSync(entryPath);
    if (!isInside(realRoot, realEntry) || !fs.statSync(realEntry).isFile()) throw new Error(`Plugin entry resolves outside package or is not a file: ${entry}`);
    const channels = Array.isArray(manifest.channels) ? manifest.channels : [];
    for (const channel of channels) if (!channel || channel.id === undefined || channel.id === null) throw new Error('Every manifest channel requires an id');
    return { ...manifest, id, entry, channels };
}

function platformModule(moduleValue) {
    if (typeof moduleValue === 'string') return moduleValue;
    if (!moduleValue || typeof moduleValue !== 'object') return 'index.js';
    const osKey = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux';
    const archKey = process.arch === 'x64' ? 'amd64' : process.arch === 'arm64' ? 'arm64' : process.arch === 'arm' ? 'arm' : process.arch;
    const selected = moduleValue[osKey] && (moduleValue[osKey][archKey] || moduleValue[osKey].amd64);
    if (!selected) throw new Error(`IntraSCADA plugin has no module for ${osKey}/${archKey}`);
    return selected;
}

function readIntraPackage(dir, folderName) {
    const manifestFile = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestFile)) return null;
    const manifest = safeJson(manifestFile, null);
    if (!manifest || typeof manifest !== 'object') throw new Error('Invalid IntraSCADA manifest.json');
    const shortcutFiles = fs.readdirSync(dir).filter(name => name.toLowerCase().endsWith('.ih'));
    if (!shortcutFiles.length) throw new Error('IntraSCADA package is missing its <plugin>.ih shortcut file');
    const shortcutFile = path.join(dir, shortcutFiles[0]);
    const shortcut = safeJson(shortcutFile, null);
    if (!shortcut || typeof shortcut !== 'object') throw new Error('Invalid IntraSCADA .ih shortcut file');
    const id = String(shortcut.id || '').trim();
    if (!ID_RE.test(id)) throw new Error('IntraSCADA .ih id is invalid');
    if (folderName && folderName !== id) throw new Error(`IntraSCADA package directory '${folderName}' must match .ih id '${id}'`);
    const schemaFile = path.join(dir, `${id}.json`);
    const schema = fs.existsSync(schemaFile) ? safeJson(schemaFile, {}) : {};
    // IntraSCADA v5 ships UI definitions separately from the channel/parameter schema.
    // Keep these JSON files intact and expose them to the generic SoftPLC form renderer.
    const uiDir = ['v5', 'v4', 'v3', ''].map(v => path.join(dir, v)).find(candidate =>
        ['formCommon.json', 'formPluginCommon.json', 'channelform.json', 'channelfolder.json'].some(name => fs.existsSync(path.join(candidate, name)))
    ) || dir;
    const forms = {};
    for (const [key, candidates] of Object.entries({ formPluginCommon: ['formCommon.json', 'formPluginCommon.json'], channelform: ['channelform.json'], channelfolder: ['channelfolder.json'] })) {
        const file = candidates.find(name => fs.existsSync(path.join(uiDir, name)));
        if (file) forms[key] = safeJson(path.join(uiDir, file), {});
    }
    const locale = safeJson(path.join(dir, 'locale', 'ru.json'), {});
    const module = platformModule(manifest.module || 'index.js');
    const spawnMode = Number(manifest.spawn) === 1;
    const commandModule = spawnMode && Boolean(manifest.run) && !module.includes('/') && !module.includes('\\') && !fs.existsSync(path.resolve(dir, module));
    let entry = module;
    if (!commandModule) {
        const entryPath = path.resolve(dir, module);
        if (!isInside(dir, entryPath) || !fs.existsSync(entryPath)) throw new Error(`IntraSCADA module is missing or outside package: ${module}`);
        const realRoot = fs.realpathSync(dir), realEntry = fs.realpathSync(entryPath);
        if (!isInside(realRoot, realEntry) || !fs.statSync(realEntry).isFile()) throw new Error(`IntraSCADA module resolves outside package: ${module}`);
        entry = module;
    }
    if (manifest.run) {
        const runPath = path.resolve(dir, String(manifest.run));
        if (!isInside(dir, runPath) || !fs.existsSync(runPath) || !fs.statSync(runPath).isFile()) throw new Error(`IntraSCADA run script is missing or outside package: ${manifest.run}`);
    }
    const version = String(shortcut.version || manifest.version || 'unknown');
    return {
        id, name: String(schema.name || manifest.name || id), version, forms, locale,
        description: String(shortcut.description || schema.description || manifest.description || ''),
        apiType: 'intrascada', manifest, shortcut, schema, dir, module,
        entry, commandModule, spawn: spawnMode,
        single: Number(manifest.single) !== 0,
        channels: [],
    };
}

function defaultParamValues(schema) {
    const out = {};
    for (const field of Array.isArray(schema.params) ? schema.params : []) {
        if (field && field.name) out[field.name] = field.val !== undefined ? field.val : (field.default !== undefined ? field.default : '');
    }
    return out;
}
function defaultIntraChannels(pkg) {
    const source = pkg.manifest.default_channel || pkg.schema.chdefault || {};
    const channel = { ...source };
    channel.id = String(channel.id || channel.chan || 'ch1');
    channel.chan = channel.chan || channel.id;
    if (channel.r === undefined) channel.r = 1;
    return [channel];
}
function defaultIntraParams(pkg, instanceId) {
    const formDefaults = {};
    for (const group of pkg.forms?.formPluginCommon?.grid || []) {
        for (const field of pkg.forms.formPluginCommon[group.id] || []) {
            if (field?.prop && field.default !== undefined) formDefaults[field.prop] = field.default;
        }
    }
    return { ...formDefaults, ...defaultParamValues(pkg.schema), id: instanceId, name: pkg.name };
}
function normalizeIntraChannels(channels) {
    if (!Array.isArray(channels)) return [];
    const seen = new Set();
    return channels.map((raw, index) => {
        const item = { ...(raw || {}) };
        const id = String(item.id || item.chan || `ch${index + 1}`).trim();
        if (!id || seen.has(id)) throw new Error(`IntraSCADA channel id is empty or duplicated: ${id}`);
        seen.add(id); item.id = id; item.chan = item.chan || id;
        return item;
    });
}
function isIntraFolderRecord(channel) {
    if (!channel || typeof channel !== 'object') return false;
    if (channel.foldertype === 'node' || channel.foldertype === 'folder') return true;
    return !channel.foldertype && channel.txt !== undefined && channel.vartype === undefined && channel.address === undefined && channel.r === undefined && channel.w === undefined;
}
function channelType(channel) {
    const raw = String(channel.vartype || channel.wvartype || '').toUpperCase();
    const aliases = { BOOL: 'BOOL', BOOLREG: 'WORD', INT8: 'SINT', UINT8: 'USINT', INT16: 'INT', UINT16: 'UINT', INT32: 'DINT', UINT32: 'UDINT', INT64: 'LINT', UINT64: 'ULINT', FLOAT: 'REAL', DOUBLE: 'LREAL', STRING: 'STRING' };
    return aliases[raw] || raw || 'REAL';
}

class PluginManager extends EventEmitter {
    constructor(options = {}) {
        super();
        this.pluginDir = path.resolve(options.pluginDir || path.join(process.cwd(), 'plugins'));
        this.configDir = path.resolve(options.configDir || path.join(process.cwd(), 'config', 'plugins'));
        this.runtimePath = options.runtimePath || null;
        this.appRoot = options.appRoot || process.cwd();
        this.intraApiPath = options.intraApiPath || path.join(__dirname, 'intrascada-pluginapi');
        this.plugins = new Map(); this.channels = new Map(); this.stopping = false;
        fs.mkdirSync(this.pluginDir, { recursive: true }); fs.mkdirSync(this.configDir, { recursive: true });
        this.refreshCatalog();
    }
    _configPath(id) { return path.join(this.configDir, `${id}.json`); }
    _readConfig(id, manifest) {
        const saved = safeJson(this._configPath(id), {});
        return { enabled: manifest.enabled !== false, ...(manifest.defaultConfig || {}), ...(saved && typeof saved === 'object' ? saved : {}) };
    }
    _writeConfig(id, config) {
        const file = this._configPath(id); fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.tmp`; fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n'); fs.renameSync(temp, file);
    }
    _readIntraConfig(instanceId, pkg) {
        const saved = safeJson(this._configPath(instanceId), null);
        const defaults = { enabled: false, autoRestart: true, maxRestarts: 5, packageId: pkg.id, params: defaultIntraParams(pkg, instanceId), channels: defaultIntraChannels(pkg) };
        if (saved && saved.packageId === pkg.id) return { ...defaults, ...saved, params: { ...defaults.params, ...(saved.params || {} ) } };
        return defaults;
    }
    _intraPackages() {
        const result = [];
        for (const entry of fs.readdirSync(this.pluginDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
            const dir = path.join(this.pluginDir, entry.name);
            if (!fs.existsSync(path.join(dir, 'manifest.json'))) continue;
            try { result.push(readIntraPackage(dir, entry.name)); }
            catch (error) { result.push({ id: entry.name, apiType: 'intrascada', dir, error: error.message }); }
        }
        return result;
    }
    _instanceConfigs() {
        const result = [];
        for (const entry of fs.readdirSync(this.configDir, { withFileTypes: true })) {
            if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'instances.json') continue;
            const id = entry.name.slice(0, -5); const config = safeJson(path.join(this.configDir, entry.name), null);
            if (config && config.packageId) result.push({ id, config });
        }
        return result;
    }
    discover() {
        const found = [];
        for (const entry of fs.readdirSync(this.pluginDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
            const dir = path.join(this.pluginDir, entry.name);
            if (fs.existsSync(path.join(dir, 'plugin.json'))) {
                try {
                    const manifest = validateManifest(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')), dir);
                    if (manifest.id !== entry.name) throw new Error(`Directory name must match manifest id '${manifest.id}'`);
                    found.push({ manifest, dir, apiType: 'softplc' });
                } catch (error) { found.push({ error: error.message, id: entry.name, dir, apiType: 'softplc' }); }
            } else if (fs.existsSync(path.join(dir, 'manifest.json'))) {
                try { found.push({ manifest: readIntraPackage(dir, entry.name), dir, apiType: 'intrascada' }); }
                catch (error) { found.push({ error: error.message, id: entry.name, dir, apiType: 'intrascada' }); }
            }
        }
        return found;
    }
    _findIntraInstance(instanceId) {
        const saved = safeJson(this._configPath(instanceId), null);
        if (!saved || !saved.packageId) return null;
        const pkg = this._intraPackages().find(x => x.id === saved.packageId && !x.error);
        return pkg ? { id: instanceId, pkg, config: this._readIntraConfig(instanceId, pkg) } : null;
    }
    list() {
        const result = [];
        for (const item of this.discover()) {
            if (item.apiType === 'softplc') {
                if (item.error) { result.push({ id: item.id, state: 'invalid', error: item.error }); continue; }
                const runtime = this.plugins.get(item.manifest.id), config = this._readConfig(item.manifest.id, item.manifest);
                result.push({ id: item.manifest.id, packageId: item.manifest.id, apiType: 'softplc', name: item.manifest.name, version: item.manifest.version, description: item.manifest.description || '', apiVersion: item.manifest.apiVersion, enabled: config.enabled !== false, state: runtime ? runtime.state : 'stopped', pid: runtime?.child?.pid || null, channels: runtime?.channels || item.manifest.channels || [], error: runtime?.error || null });
            } else if (item.error) result.push({ id: item.id, apiType: 'intrascada', state: 'invalid', error: item.error });
        }
        for (const instance of this._instanceConfigs()) {
            const found = this._findIntraInstance(instance.id); if (!found) continue;
            const runtime = this.plugins.get(instance.id), channels = runtime?.channels || this._exposeIntraChannels(instance.id, found.config.channels);
            result.push({ id: instance.id, packageId: found.pkg.id, apiType: 'intrascada', name: found.pkg.name, version: found.pkg.version, description: found.pkg.description, apiVersion: 'IntraSCADA Plugin API', enabled: found.config.enabled !== false, state: runtime ? runtime.state : 'stopped', pid: runtime?.child?.pid || null, channels, error: runtime?.error || null, single: found.pkg.single });
        }
        return result;
    }
    _exposeIntraChannels(instanceId, channels) {
        return normalizeIntraChannels(channels).filter(channel => !isIntraFolderRecord(channel)).map(channel => ({ ...channel, localId: String(channel.id), id: `${instanceId}:${String(channel.id)}`, pluginId: instanceId, title: channel.title || channel.chan || channel.desc || channel.id, vartype: channelType(channel), sourceType: channel.vartype || channel.wvartype || '', direction: Number(channel.r) === 1 ? 'input' : 'output', apiType: 'intrascada' }));
    }
    refreshCatalog() {
        for (const item of this.discover()) {
            if (!item.manifest || item.error) continue;
            if (item.apiType === 'softplc') {
                const runtime = this.plugins.get(item.manifest.id); this._setChannels(item.manifest.id, runtime ? runtime.channels : item.manifest.channels);
            }
        }
        for (const instance of this._instanceConfigs()) {
            const found = this._findIntraInstance(instance.id); if (!found) continue;
            const runtime = this.plugins.get(instance.id); this._setChannels(instance.id, runtime ? runtime.channels : this._exposeIntraChannels(instance.id, found.config.channels));
        }
        return this.getChannels();
    }
    getChannels() { return [...this.channels.values()]; }
    _setChannels(pluginId, channels) {
        for (const [key, value] of this.channels) if (value.pluginId === pluginId) this.channels.delete(key);
        for (const channel of channels || []) {
            const localId = String(channel.localId !== undefined ? channel.localId : channel.id);
            const exposedId = String(channel.id).startsWith(`${pluginId}:`) ? String(channel.id) : `${pluginId}:${localId}`;
            this.channels.set(exposedId, { ...channel, id: exposedId, localId, pluginId });
        }
    }
    async startAll() {
        this.stopping = false; const results = [];
        for (const item of this.discover()) {
            if (item.error || item.apiType !== 'softplc') continue;
            const config = this._readConfig(item.manifest.id, item.manifest);
            if (config.enabled === false) continue;
            try { await this.startPlugin(item.manifest.id); results.push(item.manifest.id); }
            catch (error) { this.emit('log', { level: 'error', pluginId: item.manifest.id, message: error.message }); }
        }
        for (const instance of this._instanceConfigs()) {
            const found = this._findIntraInstance(instance.id); if (!found || found.config.enabled === false) continue;
            try { await this.startPlugin(instance.id); results.push(instance.id); }
            catch (error) { this.emit('log', { level: 'error', pluginId: instance.id, message: error.message }); }
        }
        return results;
    }
    async startPlugin(id) {
        if (this.plugins.get(id)?.child) return true;
        const soft = this.discover().find(x => x.apiType === 'softplc' && x.manifest?.id === id);
        let runtime;
        if (soft && !soft.error) {
            const manifest = soft.manifest, config = this._readConfig(id, manifest), entry = path.resolve(soft.dir, manifest.entry), previous = this.plugins.get(id);
            runtime = { id, packageId: id, apiType: 'softplc', manifest, dir: soft.dir, config, child: null, state: 'starting', channels: manifest.channels || [], restartCount: previous?.restartCount || 0, restartTimer: null, handshakeTimer: null, stopping: false, error: null };
            this.plugins.set(id, runtime); this._setChannels(id, runtime.channels);
            const child = fork(entry, [], { execPath: this.runtimePath && fs.existsSync(this.runtimePath) ? this.runtimePath : process.execPath, execArgv: [], cwd: soft.dir, env: { ...process.env, SOFTPLC_PLUGIN_ID: id, SOFTPLC_PLUGIN_API_VERSION: String(API_VERSION) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
            this._attachChild(runtime, child, false);
            runtime.handshakeTimer = setTimeout(() => { if (runtime.child === child && runtime.state === 'starting') { runtime.state = 'handshake_timeout'; runtime.error = 'Plugin did not complete IPC handshake within 10 seconds'; this.emit('status', this._status(runtime)); try { child.kill('SIGTERM'); } catch (_) {} } }, 10000);
            if (runtime.handshakeTimer.unref) runtime.handshakeTimer.unref();
            this._send(runtime, { type: 'softplc:configure', apiVersion: API_VERSION, pluginId: id, config });
            this.emit('status', this._status(runtime)); return true;
        }
        const intra = this._findIntraInstance(id);
        if (!intra) throw new Error(`Plugin '${id}' is not installed or has an invalid manifest`);
        const { pkg, config } = intra, previous = this.plugins.get(id), entry = pkg.commandModule ? pkg.entry : path.resolve(pkg.dir, pkg.entry);
        runtime = { id, packageId: pkg.id, apiType: 'intrascada', manifest: pkg.manifest, pkg, dir: pkg.dir, config, child: null, state: 'starting', channels: this._exposeIntraChannels(id, config.channels), restartCount: previous?.restartCount || 0, restartTimer: null, stopping: false, error: null, procinfo: {} };
        this.plugins.set(id, runtime); this._setChannels(id, runtime.channels);
        const child = pkg.spawn
            ? spawn(entry, [ ...(pkg.manifest.run ? [path.resolve(pkg.dir, String(pkg.manifest.run))] : []), JSON.stringify({ id, pluginapi: this.intraApiPath }) ], { cwd: pkg.dir, env: { ...process.env, SOFTPLC_PLUGIN_ID: id }, stdio: ['pipe', 'pipe', 'pipe'] })
            : fork(entry, [JSON.stringify({ id, pluginapi: this.intraApiPath })], { execPath: this.runtimePath && fs.existsSync(this.runtimePath) ? this.runtimePath : process.execPath, execArgv: [], cwd: pkg.dir, env: { ...process.env, SOFTPLC_PLUGIN_ID: id, SOFTPLC_PLUGIN_API: 'intrascada' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
        this._attachChild(runtime, child, pkg.spawn);
        this.emit('status', this._status(runtime));
        return true;
    }
    _attachChild(runtime, child, spawnMode) {
        runtime.child = child;
        if (spawnMode) this._attachSpawnProtocol(runtime, child);
        else child.on('message', message => this._onMessage(runtime, message));
        this._pipe(child.stderr, runtime.id, 'stderr');
        if (!spawnMode) this._pipe(child.stdout, runtime.id, 'stdout');
        child.on('error', error => { runtime.error = error.message; this.emit('log', { level: 'error', pluginId: runtime.id, message: error.message }); });
        child.once('exit', (code, signal) => {
            if (runtime.child === child) runtime.child = null;
            clearTimeout(runtime.handshakeTimer);
            const previousState = runtime.state, previousError = runtime.error;
            runtime.state = runtime.stopping || this.stopping ? 'stopped' : ['api_mismatch', 'handshake_timeout'].includes(previousState) ? previousState : 'crashed';
            runtime.error = ['api_mismatch', 'handshake_timeout'].includes(previousState) ? previousError : code === 0 ? null : `Process exited (code=${code}, signal=${signal || 'none'})`;
            this.emit('status', this._status(runtime));
            if (!runtime.stopping && !this.stopping && !['api_mismatch', 'handshake_timeout'].includes(previousState) && runtime.config.autoRestart !== false) this._scheduleRestart(runtime);
        });
    }
    _attachSpawnProtocol(runtime, child) {
        let pending = ''; child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            pending += chunk; const lines = pending.split(/\r?\n/); pending = lines.pop();
            for (const line of lines) if (line.trim()) { try { this._onIntraMessage(runtime, JSON.parse(line)); } catch (error) { this.emit('log', { level: 'stdout', pluginId: runtime.id, message: line }); } }
        });
        child.stdout.on('end', () => { if (pending.trim()) this.emit('log', { level: 'stdout', pluginId: runtime.id, message: pending }); });
    }
    _pipe(stream, id, source) {
        if (!stream) return; let pending = ''; stream.setEncoding('utf8');
        stream.on('data', chunk => { pending += chunk; const lines = pending.split(/\r?\n/); pending = lines.pop(); for (const line of lines) if (line.trim()) this.emit('log', { level: source, pluginId: id, message: line }); });
        stream.on('end', () => { if (pending.trim()) this.emit('log', { level: source, pluginId: id, message: pending }); });
    }
    _onMessage(runtime, message) {
        if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
        if (runtime.apiType === 'intrascada') { this._onIntraMessage(runtime, message); return; }
        const id = runtime.id;
        switch (message.type) {
            case 'softplc:hello':
                clearTimeout(runtime.handshakeTimer); runtime.handshakeTimer = null;
                if (Number(message.apiVersion) !== API_VERSION) { runtime.error = `Plugin API mismatch: ${message.apiVersion}`; runtime.state = 'api_mismatch'; this.emit('status', this._status(runtime)); try { runtime.child?.kill('SIGTERM'); } catch (_) {} break; }
                runtime.state = 'ready'; this._send(runtime, { type: 'softplc:host', apiVersion: API_VERSION, pluginId: id }); this.emit('status', this._status(runtime)); break;
            case 'softplc:ready': clearTimeout(runtime.handshakeTimer); runtime.handshakeTimer = null; runtime.state = 'ready'; this.emit('status', this._status(runtime)); break;
            case 'io:channels': runtime.channels = Array.isArray(message.channels) ? message.channels.filter(c => c && c.id !== undefined).map(c => ({ ...c, localId: String(c.id), id: `${id}:${String(c.id)}`, pluginId: id })) : []; this._setChannels(id, runtime.channels); this.emit('channels', this.getChannels()); break;
            case 'io:input': {
                const items = (Array.isArray(message.items) ? message.items : []).filter(item => item && (item.id !== undefined || item.channelId !== undefined)).map(item => { const localId = String(item.id !== undefined ? item.id : item.channelId); const globalId = localId.startsWith(`${id}:`) ? localId : `${id}:${localId}`; return { ...item, id: globalId, localId: localId.startsWith(`${id}:`) ? localId.slice(id.length + 1) : localId, pluginId: id }; });
                this.emit('data', { pluginId: id, items }); this.emit('input', { pluginId: id, items }); break;
            }
            case 'plugin:log': this.emit('log', { level: message.level || 'info', pluginId: id, message: String(message.message || '') }); break;
            case 'plugin:status': runtime.state = String(message.state || 'working'); runtime.error = message.error || null; this.emit('status', this._status(runtime)); break;
            case 'plugin:response': this.emit('response', { pluginId: id, requestId: message.requestId, payload: message.payload, error: message.error }); break;
            default: this.emit('message', { pluginId: id, ...message });
        }
    }
    _onIntraMessage(runtime, message) {
        if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
        const id = runtime.id;
        switch (message.type) {
            case 'get': {
                const name = String(message.name || ''); let data = [];
                if (name === 'params') data = { ...runtime.config.params, data: { ...runtime.config.params } };
                else if (name === 'channels') data = normalizeIntraChannels(runtime.config.channels).filter(c => c.r === undefined || c.r === true || Number(c.r) === 1 || c.pollp === true);
                else if (name === 'devhard') data = normalizeIntraChannels(runtime.config.channels);
                else if (name === 'nodes') data = [];
                else if (name === 'extra' || name === 'persistent' || name === 'places' || name === 'devices') data = [];
                else if (name === 'get' && message.target === 'system') data = { platform: process.platform, arch: process.arch, plugin: id };
                this._send(runtime, { type: 'get', name, id: message.id, data }); break;
            }
            case 'data': {
                const items = (Array.isArray(message.data) ? message.data : []).filter(x => x && x.id !== undefined).map(item => {
                    const localId = String(item.id); return { ...item, id: localId.startsWith(`${id}:`) ? localId : `${id}:${localId}`, localId: localId.startsWith(`${id}:`) ? localId.slice(id.length + 1) : localId, pluginId: id };
                });
                if (items.length) { this.emit('data', { pluginId: id, items }); this.emit('input', { pluginId: id, items }); }
                break;
            }
            case 'debug': this.emit('log', { level: 'debug', pluginId: id, message: String(message.txt || message.message || '') }); break;
            case 'sendLog': this.emit('log', { level: 'plugin', pluginId: id, message: typeof message.data === 'string' ? message.data : JSON.stringify(message.data || {}) }); break;
            case 'working': runtime.state = 'working'; runtime.error = null; this.emit('status', this._status(runtime)); break;
            case 'procinfo': runtime.procinfo = { ...runtime.procinfo, ...(message.data || {}) }; this.emit('procinfo', { pluginId: id, data: runtime.procinfo }); break;
            case 'response': this.emit('response', { pluginId: id, payload: message.data, response: message.response, requestId: message.data?.uuid }); break;
            case 'channels': this._applyIntraChannelChange(runtime, message); break;
            case 'archive': this.emit('archive', { pluginId: id, data: message.data || [] }); break;
            case 'sendCommand': this.emit('command', { pluginId: id, data: message.data }); break;
            case 'scan': this.emit('scan', { pluginId: id, data: message }); break;
            case 'sub': this.emit('subscription', { pluginId: id, name: message.name, filter: message.filter }); break;
            case 'persistent': this.emit('persistent', { pluginId: id, op: message.op, data: message.data }); break;
            case 'logger': this.emit('logger', { pluginId: id, op: message.op, data: message.data }); break;
            default: this.emit('message', { pluginId: id, ...message });
        }
    }
    _applyIntraChannelChange(runtime, message) {
        const op = String(message.op || ''), incoming = Array.isArray(message.data) ? message.data : [message.data];
        let channels = normalizeIntraChannels(runtime.config.channels);
        if (op === 'add') channels.push(...incoming.filter(Boolean));
        else if (op === 'update') channels = channels.map(old => { const patch = incoming.find(x => x && String(x.id) === String(old.id)); return patch ? { ...old, ...patch } : old; });
        else if (op === 'remove') { const ids = new Set(incoming.filter(Boolean).map(x => String(typeof x === 'object' ? x.id : x))); channels = channels.filter(x => !ids.has(String(x.id))); }
        else return;
        runtime.config.channels = normalizeIntraChannels(channels); this._writeConfig(runtime.id, runtime.config);
        runtime.channels = this._exposeIntraChannels(runtime.id, runtime.config.channels); this._setChannels(runtime.id, runtime.channels);
        this.emit('channels', this.getChannels());
        this._send(runtime, { type: 'change', name: 'channels', data: runtime.config.channels });
    }
    _send(runtime, message) {
        if (!runtime || !runtime.child) return false;
        try {
            if (runtime.apiType === 'intrascada' && runtime.pkg?.spawn) return runtime.child.stdin.write(`${JSON.stringify(message)}\n`);
            if (!runtime.child.connected) return false;
            runtime.child.send(message); return true;
        } catch (_) { return false; }
    }
    // Extends the deadline of IntraSCADA-API plugin processes.
    heartbeat(timeoutMs) {
        for (const runtime of this.plugins.values()) {
            if (runtime.apiType === 'intrascada' && !runtime.pkg?.spawn) this._send(runtime, { type: 'softplc:heartbeat', timeoutMs });
        }
    }
    sendAct(channelId, value) {
        const channel = this.channels.get(String(channelId)); if (!channel) throw new Error(`Unknown plugin channel id: ${channelId}`);
        const runtime = this.plugins.get(channel.pluginId); if (!runtime) return false;
        if (runtime.apiType === 'intrascada') {
            const payload = { ...channel, id: channel.localId, value };
            return this._send(runtime, { type: 'act', data: [payload] });
        }
        return this._send(runtime, { type: 'io:output', items: [{ ...channel, id: channel.localId, channelId: channel.localId, value }] });
    }
    sendCommand(pluginId, command, payload = {}, requestId = undefined) {
        const runtime = this.plugins.get(pluginId); if (!runtime) throw new Error(`Plugin '${pluginId}' is not running`);
        if (runtime.apiType === 'intrascada') return this._send(runtime, { type: 'command', unit: pluginId, command, data: payload.data !== undefined ? payload.data : payload, uuid: requestId || `${Date.now()}-${Math.random().toString(16).slice(2)}` });
        return this._send(runtime, { type: 'plugin:command', command, payload, requestId });
    }
    async setEnabled(id, enabled) {
        const soft = this.discover().find(x => x.apiType === 'softplc' && x.manifest?.id === id);
        if (soft && !soft.error) { const config = this._readConfig(id, soft.manifest); config.enabled = Boolean(enabled); this._writeConfig(id, config); }
        else { const instance = this._findIntraInstance(id); if (!instance) throw new Error(`Plugin instance '${id}' is not installed`); instance.config.enabled = Boolean(enabled); this._writeConfig(id, instance.config); }
        if (enabled) await this.startPlugin(id); else await this.stopPlugin(id);
        return this.list().find(x => x.id === id);
    }
    getPluginConfig(id) {
        const soft = this.discover().find(x => x.apiType === 'softplc' && x.manifest?.id === id);
        if (soft && !soft.error) return { id, apiType: 'softplc', config: this._readConfig(id, soft.manifest), parameterSchema: [], channelSchema: [] };
        const instance = this._findIntraInstance(id); if (!instance) throw new Error(`Plugin instance '${id}' is not installed`);
        return { id, packageId: instance.pkg.id, name: instance.pkg.name, apiType: 'intrascada', single: instance.pkg.single, sharedNodeFolderFields: instance.pkg.manifest.share_node_folder_fields || [], config: instance.config, parameterSchema: instance.pkg.schema.params || [], channelSchema: instance.pkg.schema.chpattern || [], channelDefault: instance.pkg.manifest.default_channel || instance.pkg.schema.chdefault || {}, nodeFolderDefault: instance.pkg.manifest.default_channel_node_folder || { foldertype: 'node', chan: '$NewNode', unitid: 1 }, forms: instance.pkg.forms || {}, locale: instance.pkg.locale || {}, toolData: { comports: serialPortOptions(), loglevelList: [{ id: 0, title: 'Низкий' }, { id: 1, title: 'Средний' }, { id: 2, title: 'Высокий' }] } };
    }
    async savePluginConfig(id, patch) {
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Plugin config must be an object');
        const instance = this._findIntraInstance(id); if (!instance) throw new Error('Only IntraSCADA plugin instance configuration is editable here');
        const next = { ...instance.config, params: { ...instance.config.params, ...(patch.params || {}) }, channels: normalizeIntraChannels(patch.channels || instance.config.channels) };
        this._writeConfig(id, next);
        const wasEnabled = next.enabled !== false;
        await this.stopPlugin(id);
        if (wasEnabled) await this.startPlugin(id);
        this.refreshCatalog(); this.emit('channels', this.getChannels());
        return this.getPluginConfig(id);
    }
    async createInstance(packageId) {
        const pkg = this._intraPackages().find(x => x.id === packageId && !x.error); if (!pkg) throw new Error(`IntraSCADA plugin package '${packageId}' not found`);
        if (pkg.single && this._instanceConfigs().some(x => x.config.packageId === packageId)) throw new Error(`Plugin '${packageId}' allows only one instance`);
        const existing = new Set(this._instanceConfigs().map(x => x.id));
        let id = pkg.single ? packageId : `${packageId}1`, n = 1;
        while (existing.has(id)) id = `${packageId}${++n}`;
        const config = { packageId, enabled: false, autoRestart: true, maxRestarts: 5, params: defaultIntraParams(pkg, id), channels: defaultIntraChannels(pkg) };
        this._writeConfig(id, config); this.refreshCatalog(); return this.list().find(x => x.id === id);
    }
    async uninstall(id) {
        await this.stopPlugin(id);
        const instance = this._findIntraInstance(id);
        if (instance) {
            fs.rmSync(this._configPath(id), { force: true }); this._setChannels(id, []); this.plugins.delete(id);
            const remaining = this._instanceConfigs().some(x => x.config.packageId === instance.pkg.id);
            if (!remaining) fs.rmSync(instance.pkg.dir, { recursive: true, force: true });
            return true;
        }
        const dir = path.join(this.pluginDir, id);
        if (!isInside(this.pluginDir, dir) || !fs.existsSync(path.join(dir, 'plugin.json'))) throw new Error(`Plugin '${id}' is not installed`);
        fs.rmSync(dir, { recursive: true, force: true }); this._setChannels(id, []); this.plugins.delete(id); return true;
    }
    _scheduleRestart(runtime) {
        const max = Number.isInteger(runtime.config.maxRestarts) ? runtime.config.maxRestarts : 5;
        if (runtime.restartCount >= max) { runtime.state = 'failed'; runtime.error = `Restart limit reached (${max})`; this.emit('status', this._status(runtime)); return; }
        const delayMs = Math.min(1000 * (2 ** runtime.restartCount++), 30000);
        runtime.state = 'restart_pending'; this.emit('status', { ...this._status(runtime), delayMs });
        runtime.restartTimer = setTimeout(() => { if (!runtime.stopping && !this.stopping) this.startPlugin(runtime.id).catch(error => { runtime.error = error.message; }); }, delayMs);
        if (runtime.restartTimer.unref) runtime.restartTimer.unref();
    }
    _status(runtime) { return { id: runtime.id, packageId: runtime.packageId, apiType: runtime.apiType, state: runtime.state, pid: runtime.child && runtime.child.pid || null, error: runtime.error || null, channelCount: runtime.channels.length, procinfo: runtime.procinfo || {} }; }
    async stopPlugin(id) {
        const runtime = this.plugins.get(id); if (!runtime) return;
        runtime.stopping = true; clearTimeout(runtime.restartTimer); clearTimeout(runtime.handshakeTimer);
        const child = runtime.child;
        if (!child) { runtime.state = 'stopped'; return; }
        this._send(runtime, runtime.apiType === 'intrascada' ? { type: 'stop' } : { type: 'softplc:shutdown', reason: 'host-stop' });
        await new Promise(resolve => {
            let done = false; const finish = () => { if (!done) { done = true; resolve(); } };
            child.once('exit', finish);
            const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { try { child.kill('SIGTERM'); } catch (_) {} } finish(); }, 1800);
            if (timer.unref) timer.unref();
        });
        if (runtime.child === child) runtime.child = null; runtime.state = 'stopped'; this.emit('status', this._status(runtime));
    }
    async installArchive(base64) {
        if (typeof base64 !== 'string' || base64.length < 16 || base64.length > 200 * 1024 * 1024) throw new Error('Invalid plugin archive payload');
        const AdmZip = require('adm-zip'); const zip = new AdmZip(Buffer.from(base64, 'base64')), entries = zip.getEntries();
        const stagingRoot = path.join(this.pluginDir, `.install-${process.pid}-${Date.now()}`); fs.mkdirSync(stagingRoot, { recursive: true });
        try {
            if (entries.length > 50000) throw new Error('Plugin archive contains too many entries (maximum 50000)');
            let expandedBytes = 0;
            for (const entry of entries) {
                const name = String(entry.entryName || '').replace(/\\/g, '/');
                if (!name) continue;
                // ZIP files created on macOS commonly contain AppleDouble metadata.
                // Ignore it so the actual package root remains unambiguous.
                const parts = name.split('/');
                const baseName = parts[parts.length - 1];
                if (parts[0] === '__MACOSX' || baseName === '.DS_Store' || parts.some(part => part.startsWith('._'))) continue;
                if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || parts.includes('..')) throw new Error(`Unsafe path in plugin archive: ${name}`);
                const target = path.resolve(stagingRoot, name);
                if (target !== stagingRoot && !isInside(stagingRoot, target)) throw new Error(`Unsafe path in plugin archive: ${name}`);
                if (entry.isDirectory) fs.mkdirSync(target, { recursive: true });
                else { const data = entry.getData(); expandedBytes += data.length; if (expandedBytes > 1024 * 1024 * 1024) throw new Error('Expanded plugin package exceeds 1 GB'); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, data); }
            }
            let packageRoot = stagingRoot;
            // Do not run npm install/npm ci here. The package is installed offline,
            // preserving every archived file including node_modules and native addons.
            const hasManifest = root => fs.existsSync(path.join(root, 'plugin.json')) || fs.existsSync(path.join(root, 'manifest.json'));
            if (!hasManifest(packageRoot)) {
                const dirs = fs.readdirSync(stagingRoot, { withFileTypes: true }).filter(x => x.isDirectory());
                if (dirs.length === 1 && hasManifest(path.join(stagingRoot, dirs[0].name))) packageRoot = path.join(stagingRoot, dirs[0].name);
            }
            let result;
            if (fs.existsSync(path.join(packageRoot, 'plugin.json'))) {
                const manifest = validateManifest(JSON.parse(fs.readFileSync(path.join(packageRoot, 'plugin.json'), 'utf8')), packageRoot);
                const destination = path.join(this.pluginDir, manifest.id); if (fs.existsSync(destination)) throw new Error(`Plugin '${manifest.id}' is already installed`);
                fs.renameSync(packageRoot, destination); this._writeConfig(manifest.id, { ...(manifest.defaultConfig || {}), enabled: false });
                result = { id: manifest.id, name: manifest.name, version: manifest.version, apiType: 'softplc', state: 'installed', enabled: false };
            } else {
                const pkg = readIntraPackage(packageRoot, null);
                const destination = path.join(this.pluginDir, pkg.id); if (fs.existsSync(destination)) throw new Error(`Plugin package '${pkg.id}' is already installed`);
                fs.renameSync(packageRoot, destination);
                const installedPkg = readIntraPackage(destination, pkg.id);
                let instanceId = installedPkg.single ? installedPkg.id : `${installedPkg.id}1`, n = 1;
                while (fs.existsSync(this._configPath(instanceId))) instanceId = `${installedPkg.id}${++n}`;
                this._writeConfig(instanceId, { packageId: installedPkg.id, enabled: false, autoRestart: true, maxRestarts: 5, params: defaultIntraParams(installedPkg, instanceId), channels: defaultIntraChannels(installedPkg) });
                result = { id: instanceId, packageId: installedPkg.id, name: installedPkg.name, version: installedPkg.version, apiType: 'intrascada', state: 'installed', enabled: false, note: 'IntraSCADA Plugin API compatible package' };
            }
            this.refreshCatalog(); return result;
        } finally { fs.rmSync(stagingRoot, { recursive: true, force: true }); }
    }
    async stopAll() { this.stopping = true; await Promise.all([...this.plugins.keys()].map(id => this.stopPlugin(id))); }
}

module.exports = { PluginManager, validateManifest, API_VERSION, readIntraPackage, defaultParamValues, defaultIntraChannels };
