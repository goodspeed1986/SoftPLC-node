'use strict';

// Compatibility implementation of the documented IntraSCADA JavaScript plugin API.
// It intentionally implements the process/IPC contract used by field plugins; it
// does not emulate IntraSCADA's project/device database or visual admin UI.
const EventEmitter = require('node:events');

module.exports = function createIntraScadaPlugin() {
    if (typeof process.send !== 'function') throw new Error('IntraSCADA Plugin API requires a fork() IPC channel');
    const events = new EventEmitter();
    let nextId = 1;
    const pending = new Map();
    const handlers = { act: [], command: [], stop: [], scan: [], change: new Map(), sub: new Map(), dbwritten: new Map() };

    function send(message) {
        try { if (process.connected) process.send(message); } catch (_) {}
    }
    function request(name, params = {}) {
        const id = nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { pending.delete(id); reject(new Error(`IntraSCADA API request timed out: ${name}`)); }, 10000);
            if (timer.unref) timer.unref();
            pending.set(id, { resolve, reject, timer });
            send({ type: 'get', name, id, ...params });
        });
    }
    function addHandler(collection, key, callback) {
        if (typeof callback !== 'function') return;
        const normalized = key || '*';
        if (collection instanceof Map) {
            if (!collection.has(normalized)) collection.set(normalized, []);
            collection.get(normalized).push(callback);
        } else collection.push(callback);
    }
    function dispatch(collection, key, payload) {
        const callbacks = collection instanceof Map
            ? [...(collection.get(key) || []), ...(collection.get('*') || [])]
            : collection;
        for (const callback of callbacks) {
            try { Promise.resolve(callback(payload)).catch(err => plugin.log(`API callback error: ${err.message}`, 1)); }
            catch (err) { plugin.log(`API callback error: ${err.message}`, 1); }
        }
    }

    const plugin = {
        params: { get: () => request('params') },
        channels: { get: () => request('channels'), onChange: callback => addHandler(handlers.change, 'channels', callback) },
        devhard: { get: () => request('devhard') },
        extra: { get: () => request('extra') },
        persistent: { get: () => request('persistent'), set: data => send({ type: 'persistent', op: 'set', data }) },
        places: { get: () => request('places') },
        devices: { get: filter => request('devices', { filter }) },
        nodes: { get: () => request('nodes') },
        get: (name, ...args) => request('get', { target: name, args }),
        log: (txt, level = 0) => send({ type: 'debug', txt: typeof txt === 'string' ? txt : String(txt), level }),
        logger: { setParams: params => send({ type: 'logger', op: 'setParams', data: params || {} }) },
        send: message => send(message),
        sendData: data => send({ type: 'data', data: Array.isArray(data) ? data : [] }),
        sendArchive: data => send({ type: 'archive', data: Array.isArray(data) ? data : [] }),
        sendLog: txt => send({ type: 'sendLog', data: txt }),
        sendCommand: command => send({ type: 'sendCommand', data: command }),
        sendResponse: (message, response = 1) => send({ type: 'response', data: message, response }),
        sendWorkingState: () => send({ type: 'working' }),
        onAct: callback => addHandler(handlers.act, null, callback),
        onCommand: callback => addHandler(handlers.command, null, callback),
        onScan: callback => addHandler(handlers.scan, null, callback),
        onChange: (name, callback) => addHandler(handlers.change, name, callback),
        onSub: (name, filter, callback) => {
            if (typeof filter === 'function') { callback = filter; filter = undefined; }
            addHandler(handlers.sub, name, callback);
            send({ type: 'sub', name, filter });
        },
        onDbwritten: (name, callback) => addHandler(handlers.dbwritten, name, callback),
        onStop: callback => addHandler(handlers.stop, null, callback),
        getPassword: (params, propname = 'password') => params && params[propname],
        compareVersion: (a, b) => {
            const aa = String(a || '0').split('.').map(Number), bb = String(b || '0').split('.').map(Number);
            for (let i = 0; i < 3; i++) { const x = aa[i] || 0, y = bb[i] || 0; if (x !== y) return x > y ? i + 1 : 0; }
            return 0;
        },
        exit: (code = 0, txt = '') => { if (txt) plugin.log(txt); process.exit(Number(code) || 0); }
    };

    // Dead man's switch: leaving the process is the surest way to stop polling.
    let deadline = null;
    process.on('message', message => {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'softplc:heartbeat') {
            clearTimeout(deadline);
            deadline = setTimeout(() => process.exit(3), Number(message.timeoutMs) || 1000);
            return;
        }
        if (message.type === 'get' && message.id !== undefined) {
            const item = pending.get(message.id);
            if (item) { clearTimeout(item.timer); pending.delete(message.id); item.resolve(message.data); }
            return;
        }
        switch (message.type) {
            case 'act': dispatch(handlers.act, null, message); break;
            case 'command': dispatch(handlers.command, null, message); break;
            case 'scan': dispatch(handlers.scan, null, message); break;
            case 'change': dispatch(handlers.change, message.name, message.data); break;
            case 'sub': dispatch(handlers.sub, message.name, message.data); break;
            case 'dbwritten': dispatch(handlers.dbwritten, message.name, message.data); break;
            case 'stop': dispatch(handlers.stop, null, message); break;
            case 'shutdown': dispatch(handlers.stop, null, message); break;
            case 'softplc:shutdown': dispatch(handlers.stop, null, message); break;
            default: events.emit(message.type, message);
        }
    });
    process.on('disconnect', () => {
        for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('IntraSCADA host disconnected')); }
        pending.clear();
        process.exit(3); // no host, no PLC: do not keep modules alive
    });
    return plugin;
};
