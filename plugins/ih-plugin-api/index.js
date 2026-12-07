'use strict';

// Minimal IntraSCADA v5 plugin API compatibility layer for the SoftPLC host.
// This module runs inside the isolated plugin child process.
module.exports = function createPluginApi() {
    const send = (message) => {
        if (typeof process.send === 'function' && process.connected) process.send(message);
    };
    // PluginHost supplies config.json as process.argv[2]. Keep the API
    // compatible with the original IntraSCADA driver's async get() calls.
    let startupConfig = {};
    try { startupConfig = JSON.parse(process.argv[2] || '{}'); } catch (_) {}
    const state = {
        params: startupConfig.params && typeof startupConfig.params === 'object' ? startupConfig.params : {},
        channels: Array.isArray(startupConfig.channels) ? startupConfig.channels : [],
        onAct: null,
        onCommand: null,
        onChannelsChange: null
    };

    process.on('message', (message) => {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'softplc:act' && state.onAct) state.onAct(message.data);
        else if (message.type === 'softplc:command' && state.onCommand) {
            Promise.resolve(state.onCommand(message.data)).catch((err) =>
                send({ type: 'softplc:log', level: 'error', message: err.message || String(err) }));
        } else if (message.type === 'softplc:channels' && Array.isArray(message.channels)) {
            state.channels = message.channels;
            if (state.onChannelsChange) state.onChannelsChange();
        }
    });

    return {
        params: { get: async () => state.params },
        channels: {
            get: async () => state.channels,
            onChange: (callback) => { state.onChannelsChange = callback; }
        },
        onAct: (callback) => { state.onAct = callback; },
        onCommand: (callback) => { state.onCommand = callback; },
        sendData: (data) => send({ type: 'softplc:data', data }),
        sendWorkingState: () => send({ type: 'softplc:working' }),
        sendResponse: (data, status) => send({ type: 'softplc:response', data, status }),
        log: (message, level = 0) => send({ type: 'softplc:log', message: String(message), level }),
        exit: (code = 0, message = '') => {
            send({ type: 'softplc:log', level: code ? 'error' : 'info', message: String(message) });
            process.exitCode = Number(code) || 0;
            setImmediate(() => process.exit(process.exitCode));
        }
    };
};
