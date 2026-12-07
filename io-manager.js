'use strict';

class IoManager {
    constructor(options = {}) {
        this.engine = options.engine;
        this.pluginHost = options.pluginHost;
        this.mappings = Array.isArray(options.mappings) ? options.mappings : [];
        this.values = new Map();
        this.lastOutputValues = new Map();
        this.mappingErrors = [];
    }

    _mappingForChannel(channelId) {
        return this.mappings.filter(m => String(m.channelId) === String(channelId));
    }

    _findField(fields, name) {
        const target = String(name || '').toUpperCase();
        return (fields || []).find(f => String(f.name || '').toUpperCase() === target);
    }

    _transform(value, scale, offset) {
        const n = Number(value);
        if (!Number.isFinite(n)) return value;
        return n * (Number.isFinite(Number(scale)) ? Number(scale) : 1) + (Number.isFinite(Number(offset)) ? Number(offset) : 0);
    }

    handlePluginData(items) {
        for (const item of items) {
            if (!item || item.id === undefined) continue;
            const record = {
                value: item.value,
                chstatus: item.chstatus,
                title: item.title,
                timestamp: Date.now()
            };
            this.values.set(String(item.id), record);
            if (!Object.prototype.hasOwnProperty.call(item, 'value')) continue;
            for (const mapping of this._mappingForChannel(item.id)) {
                if (mapping.direction !== 'input') continue;
                const input = this._findField(this.engine && this.engine.meta && this.engine.meta.inputs, mapping.variable);
                if (!input) {
                    this._mappingError(mapping, `IEC input '${mapping.variable}' not found in engine.meta.inputs`);
                    continue;
                }
                if (this.engine.forcedVars && this.engine.forcedVars.has(String(input.name).toUpperCase())) continue;
                const value = this._transform(item.value, mapping.scale, mapping.offset);
                try {
                    this.engine.writeInputs({ [input.name]: value });
                } catch (err) {
                    this._mappingError(mapping, `writeInputs failed: ${err.message}`);
                }
            }
        }
    }

    publishOutputs(outputs) {
        if (!outputs || !this.pluginHost) return;
        for (const mapping of this.mappings) {
            if (mapping.direction !== 'output') continue;
            const field = this._findField(this.engine && this.engine.meta && this.engine.meta.outputs, mapping.variable);
            if (!field) {
                this._mappingError(mapping, `IEC output '${mapping.variable}' not found in engine.meta.outputs`);
                continue;
            }
            const value = outputs[field.name];
            if (value === undefined) continue;
            const scale = Number(mapping.scale);
            const offset = Number(mapping.offset);
            const s = Number.isFinite(scale) && scale !== 0 ? scale : 1;
            const o = Number.isFinite(offset) ? offset : 0;
            const pluginValue = (typeof value === 'number' && Number.isFinite(value)) ? (value - o) / s : value;
            const key = `${mapping.channelId}:${mapping.variable}`;
            if (Object.is(this.lastOutputValues.get(key), pluginValue)) continue;
            try {
                if (this.pluginHost.sendAct(mapping.channelId, pluginValue)) this.lastOutputValues.set(key, pluginValue);
            } catch (err) {
                this._mappingError(mapping, `output command failed: ${err.message}`);
            }
        }
    }

    _mappingError(mapping, message) {
        const key = `${mapping.channelId}:${mapping.variable}:${message}`;
        if (this.mappingErrors.includes(key)) return;
        this.mappingErrors.push(key);
        console.warn(`[I/O Mapping] channel=${mapping.channelId} variable=${mapping.variable}: ${message}`);
    }

    getSnapshot() {
        return Array.from(this.values.entries()).map(([channelId, data]) => ({ channelId, ...data }));
    }
}

module.exports = { IoManager };
