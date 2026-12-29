'use strict';

const IEC_RANGES = {
    SINT: [-128, 127], USINT: [0, 255], BYTE: [0, 255],
    INT: [-32768, 32767], UINT: [0, 65535], WORD: [0, 65535],
    DINT: [-2147483648, 2147483647], UDINT: [0, 4294967295], DWORD: [0, 4294967295],
};
const IEC_NUMERIC = new Set([
    ...Object.keys(IEC_RANGES), 'REAL', 'LREAL'
]);
const SOURCE_ALIASES = {
    INT8: 'SINT', UINT8: 'USINT', INT16: 'INT', UINT16: 'UINT',
    INT32: 'DINT', UINT32: 'UDINT', FLOAT: 'REAL', FLOAT32: 'REAL',
    FLOAT64: 'LREAL', DOUBLE: 'LREAL', BIT: 'BOOL', COIL: 'BOOL',
    BOOLEAN: 'BOOL', BOOL: 'BOOL',
};

function upper(value) { return String(value == null ? '' : value).trim().toUpperCase(); }
function finiteNumber(value, label) {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error(`${label} is not a finite number`);
    return n;
}
function parseBool(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
    if (typeof value === 'string') {
        const v = value.trim().toLowerCase();
        if (['1', 'true', 'on', 'yes'].includes(v)) return true;
        if (['0', 'false', 'off', 'no'].includes(v)) return false;
    }
    throw new Error(`cannot convert '${value}' to BOOL`);
}

class IoManager {
    constructor(options = {}) {
        this.engine = options.engine;
        this.pluginHost = options.pluginHost;
        this.mappings = Array.isArray(options.mappings) ? options.mappings : [];
        this.channels = new Map((options.channels || (this.pluginHost && this.pluginHost.config && this.pluginHost.config.channels) || [])
            .map(channel => [String(channel.id), channel]));
        this.values = new Map();
        this.lastOutputValues = new Map();
        this.mappingErrors = [];
        this.mappingStates = new Map();
        this._resolved = new Map();
        this._lastMetaRef = null;
        this._validateMappings();
    }

    setChannels(channels) {
        this.channels = new Map((Array.isArray(channels) ? channels : []).map(channel => [String(channel.id), channel]));
        this._validateMappings();
        return this.getMappingStatus();
    }

    _mappingKey(mapping) { return `${mapping.channelId}:${mapping.variable}:${String(mapping.direction || '').toLowerCase()}`; }

    setMappings(mappings) {
        if (!Array.isArray(mappings)) throw new TypeError('mappings must be an array');
        this.mappings = mappings;
        this.mappingErrors = [];
        this.mappingStates.clear();
        this._validateMappings();
        return this.getMappingStatus();
    }

    _state(mapping) {
        const key = this._mappingKey(mapping);
        if (!this.mappingStates.has(key)) {
            this.mappingStates.set(key, {
                startedAt: Date.now(), lastGoodAt: null, lastAppliedQuality: null,
                staleHandled: false, disabledUntilGood: false, lastError: null,
            });
        }
        return this.mappingStates.get(key);
    }

    _fieldIndex() {
        const fields = [
            ...((this.engine && this.engine.meta && this.engine.meta.variableRegistry) || []),
            ...((this.engine && this.engine.meta && this.engine.meta.inputs) || []),
            ...((this.engine && this.engine.meta && this.engine.meta.outputs) || []),
        ];
        const index = new Map();
        for (const field of fields) {
            for (const key of [field.fullPath, field.name, field.rawName]) {
                const k = upper(key);
                if (!k) continue;
                if (!index.has(k)) index.set(k, field);
                else {
                    const existing = index.get(k);
                    if (existing && upper(existing.fullPath) !== upper(field.fullPath)) index.set(k, null);
                }
            }
        }
        return index;
    }

    _validateMappings() {
        this._resolved.clear();
        this.mappingErrors = [];
        this._lastMetaRef = this.engine && this.engine.meta;
        // Engine metadata is populated only after the first successful IEC build.
        // Defer validation rather than reporting every configured mapping as broken.
        if (!this._lastMetaRef) return;
        const index = this._fieldIndex();
        for (const mapping of this.mappings) {
            if (!mapping || mapping.enabled === false) continue;
            const direction = String(mapping.direction || '').toLowerCase();
            if (!['input', 'output'].includes(direction)) {
                this._mappingError(mapping, `invalid direction '${mapping.direction}'`);
                continue;
            }
            const channel = this.channels.get(String(mapping.channelId));
            if (!channel) {
                this._mappingError(mapping, `Modbus channel '${mapping.channelId}' does not exist`);
                continue;
            }
            const lookupKey = upper(mapping.variable);
            const field = index.get(lookupKey);
            if (!field) {
                this._mappingError(mapping, index.has(lookupKey)
                    ? `IEC variable alias '${mapping.variable}' is ambiguous; use fullPath`
                    : `IEC variable '${mapping.variable}' not found`);
                continue;
            }
            const expected = direction;
            const actual = String(field.direction || 'internal').toLowerCase();
            if (actual !== expected) {
                this._mappingError(mapping, `direction mismatch: mapping=${expected}, IEC variable=${actual}`);
                continue;
            }
            const ioFields = direction === 'input'
                ? ((this.engine && this.engine.meta && this.engine.meta.inputs) || [])
                : ((this.engine && this.engine.meta && this.engine.meta.outputs) || []);
            const ioField = ioFields.find(f => upper(f.fullPath) === upper(field.fullPath) ||
                upper(f.name) === upper(field.name) || upper(f.rawName) === upper(field.rawName));
            if (!ioField) {
                this._mappingError(mapping, `IEC ${direction} '${mapping.variable}' is not exposed by runtime bridge`);
                continue;
            }
            if (ioField.isTime || !ioField.iecType || ioField.iecType === 'TIME') {
                this._mappingError(mapping, `IEC type ${ioField.iecType || 'unknown'} is not supported for I/O mapping`);
                continue;
            }
            this._resolved.set(this._mappingKey(mapping), { field: ioField, channel, direction });
            this._state(mapping);
        }
    }

    _refreshIfNeeded() {
        const current = this.engine && this.engine.meta;
        if (current !== this._lastMetaRef) this._validateMappings();
    }

    _mappingForChannel(channelId) {
        return this.mappings.filter(m => m && m.enabled !== false && String(m.channelId) === String(channelId));
    }

    _quality(item, mapping) {
        const q = mapping.quality || {};
        const raw = item.quality !== undefined ? item.quality : item.chstatus;
        if (typeof raw === 'boolean') return raw ? 'GOOD' : 'BAD';
        if (typeof raw === 'string') {
            const s = raw.trim().toUpperCase();
            if (['GOOD', 'OK', 'VALID', 'ONLINE', '0'].includes(s)) return 'GOOD';
            if (['BAD', 'INVALID', 'ERROR', 'OFFLINE', 'STALE', 'FAULT'].includes(s)) return 'BAD';
        }
        if (Array.isArray(q.goodValues) && q.goodValues.some(v => Object.is(v, raw) || String(v) === String(raw))) return 'GOOD';
        if (Array.isArray(q.badValues) && q.badValues.some(v => Object.is(v, raw) || String(v) === String(raw))) return 'BAD';
        // Modbus plugin's numeric/string chstatus semantics are driver-specific.
        // Preserve legacy behavior unless strict quality mapping is requested.
        return q.strict ? 'UNKNOWN' : 'GOOD';
    }

    _convertInput(rawValue, mapping, field, channel) {
        const type = upper(field.iecType);
        const sourceRaw = upper(mapping.sourceType || channel.vartype || '');
        const sourceType = SOURCE_ALIASES[sourceRaw] || sourceRaw;
        if (sourceType && sourceType !== 'BOOL' && !IEC_NUMERIC.has(sourceType)) {
            throw new Error(`unsupported Modbus source type '${sourceRaw}'`);
        }
        if (type === 'BOOL') {
            if (sourceType && sourceType !== 'BOOL' && !IEC_NUMERIC.has(sourceType)) {
                throw new Error(`source type ${sourceRaw} cannot be mapped to BOOL`);
            }
            return parseBool(rawValue);
        }
        if (!IEC_NUMERIC.has(type)) throw new Error(`unsupported IEC type ${type}`);
        if (sourceType === 'BOOL') throw new Error(`BOOL source cannot be mapped to numeric IEC type ${type}`);
        let n = finiteNumber(rawValue, 'channel value');
        const sourceRange = IEC_RANGES[sourceType];
        if (sourceRange && (n < sourceRange[0] || n > sourceRange[1])) {
            throw new Error(`${n} is outside source channel type ${sourceRaw} range [${sourceRange[0]}, ${sourceRange[1]}]`);
        }
        const scale = mapping.transform && mapping.transform.scale !== undefined ? mapping.transform.scale : mapping.scale;
        const offset = mapping.transform && mapping.transform.offset !== undefined ? mapping.transform.offset : mapping.offset;
        n = n * (scale === undefined ? 1 : finiteNumber(scale, 'scale')) +
            (offset === undefined ? 0 : finiteNumber(offset, 'offset'));
        if (!Number.isFinite(n)) throw new Error('transformed value is not finite');
        if (IEC_RANGES[type]) {
            if (!Number.isInteger(n)) throw new Error(`${type} requires an integer value`);
            const [min, max] = IEC_RANGES[type];
            if (n < min || n > max) throw new Error(`${n} is outside ${type} range [${min}, ${max}]`);
        }
        // sourceType is retained in diagnostics; conversion is numeric and explicit.
        return n;
    }

    _isForced(field) {
        const forced = this.engine && this.engine.forcedVars;
        if (!forced || typeof forced.has !== 'function') return false;
        return [field.name, field.fullPath, field.rawName].some(k => k &&
            (forced.has(String(k)) || forced.has(upper(k))));
    }

    handlePluginData(items) {
        this._refreshIfNeeded();
        if (!Array.isArray(items)) return;
        const stagedInputs = {};
        const now = Date.now();
        for (const item of items) {
            if (!item || item.id === undefined) continue;
            const channelId = String(item.id);
            const record = {
                value: item.value, chstatus: item.chstatus, quality: item.quality,
                title: item.title, timestamp: now,
            };
            this.values.set(channelId, record);
            for (const mapping of this._mappingForChannel(channelId)) {
                const key = this._mappingKey(mapping);
                const resolved = this._resolved.get(key);
                if (!resolved || resolved.direction !== 'input' || !Object.prototype.hasOwnProperty.call(item, 'value')) continue;
                const state = this._state(mapping);
                const quality = this._quality(item, mapping);
                if (quality !== 'GOOD') {
                    this._applyBadQuality(mapping, resolved.field, state, quality, stagedInputs);
                    continue;
                }
                try {
                    if (state.disabledUntilGood) state.disabledUntilGood = false;
                    const value = this._convertInput(item.value, mapping, resolved.field, resolved.channel);
                    state.lastGoodAt = now;
                    state.staleHandled = false;
                    state.lastAppliedQuality = 'GOOD';
                    if (!this._isForced(resolved.field)) stagedInputs[resolved.field.fullPath || resolved.field.name] = value;
                } catch (err) {
                    this._mappingError(mapping, `input conversion failed: ${err.message}`);
                    this._applyBadQuality(mapping, resolved.field, state, 'BAD_VALUE', stagedInputs);
                }
            }
        }
        if (Object.keys(stagedInputs).length && this.engine && typeof this.engine.writeInputs === 'function') {
            try { this.engine.writeInputs(stagedInputs); }
            catch (err) {
                for (const mapping of this.mappings) {
                    if (this._resolved.has(this._mappingKey(mapping))) this._mappingError(mapping, `writeInputs failed: ${err.message}`);
                }
            }
        }
        this.expireStaleInputs(now);
    }

    _applyBadQuality(mapping, field, state, quality, stagedInputs) {
        const policy = upper((mapping.quality && mapping.quality.onBad) || 'HOLD');
        state.lastAppliedQuality = quality;
        if (policy === 'SAFE_VALUE' && !state.staleHandled && !this._isForced(field)) {
            const safeValue = mapping.quality && Object.prototype.hasOwnProperty.call(mapping.quality, 'safeValue')
                ? mapping.quality.safeValue : 0;
            try {
                stagedInputs[field.fullPath || field.name] = this._convertInput(safeValue,
                    { ...mapping, scale: 1, offset: 0, transform: { scale: 1, offset: 0 } }, field, { vartype: field.iecType });
                state.staleHandled = true;
            } catch (err) { this._mappingError(mapping, `safeValue rejected: ${err.message}`); }
        } else if (policy === 'DISABLE_UPDATE') {
            state.disabledUntilGood = true;
        } else if (!['HOLD', 'SAFE_VALUE', 'DISABLE_UPDATE'].includes(policy)) {
            this._mappingError(mapping, `unknown onBad policy '${policy}', using HOLD`);
        }
    }

    expireStaleInputs(now = Date.now()) {
        const stagedInputs = {};
        for (const mapping of this.mappings) {
            const key = this._mappingKey(mapping);
            const resolved = this._resolved.get(key);
            if (!resolved || resolved.direction !== 'input') continue;
            const state = this._state(mapping);
            const timeout = Number(mapping.quality && mapping.quality.timeoutMs) || 2000;
            const reference = state.lastGoodAt || state.startedAt;
            if (now - reference < timeout || state.staleHandled) continue;
            this._applyBadQuality(mapping, resolved.field, state, 'STALE', stagedInputs);
            state.staleHandled = true;
        }
        if (Object.keys(stagedInputs).length && this.engine && typeof this.engine.writeInputs === 'function') {
            try { this.engine.writeInputs(stagedInputs); }
            catch (err) { this._mappingError({ channelId: '*', variable: '*' }, `stale input update failed: ${err.message}`); }
        }
    }

    // One exchange step: read only the mapped outputs and hand them to plugins.
    publishCycle() {
        if (!this.engine || !this.engine.isRunning || !this.engine.bridge) return;
        this._refreshIfNeeded();
        const names = [];
        for (const { field, direction } of this._resolved.values()) {
            if (direction === 'output') names.push(field.fullPath || field.name);
        }
        if (Date.now() - (this._refreshedAt || 0) >= 1000) {
            this._refreshedAt = Date.now();
            this.lastOutputValues.clear();
        }
        this.publishOutputs(this.engine.readOutputs(names));
    }

    publishOutputs(outputs) {
        this._refreshIfNeeded();
        if (!outputs || !this.pluginHost) return;
        const now = Date.now();
        this.expireStaleInputs(now);
        for (const mapping of this.mappings) {
            if (!mapping || mapping.enabled === false || String(mapping.direction).toLowerCase() !== 'output') continue;
            const key = this._mappingKey(mapping);
            const resolved = this._resolved.get(key);
            if (!resolved) continue;
            const { field, channel } = resolved;
            const record = this.values.get(String(mapping.channelId));
            const quality = record ? this._quality(record, mapping) : 'UNKNOWN';
            if (quality === 'BAD') {
                this._mappingError(mapping, 'output blocked: channel quality is BAD');
                continue;
            }
            const q = mapping.quality || {};
            if ((q.strict || q.requireGood) && (!record || quality !== 'GOOD' ||
                now - record.timestamp > (Number(q.timeoutMs) || 2000))) {
                this._mappingError(mapping, 'output blocked: channel quality is unknown or stale');
                continue;
            }
            const value = outputs[field.name] !== undefined ? outputs[field.name] : outputs[field.rawName];
            if (value === undefined) continue;
            let pluginValue;
            try {
                const scale = mapping.transform && mapping.transform.scale !== undefined ? mapping.transform.scale : mapping.scale;
                const offset = mapping.transform && mapping.transform.offset !== undefined ? mapping.transform.offset : mapping.offset;
                const s = scale === undefined ? 1 : finiteNumber(scale, 'scale');
                const o = offset === undefined ? 0 : finiteNumber(offset, 'offset');
                if (s === 0) throw new Error('scale cannot be zero for output mapping');
                pluginValue = typeof value === 'number' ? (value - o) / s : value;
                if (typeof pluginValue === 'number' && !Number.isFinite(pluginValue)) throw new Error('output value is not finite');
                const targetRaw = upper(mapping.targetType || channel.wvartype || channel.vartype || '');
                const targetType = SOURCE_ALIASES[targetRaw] || targetRaw;
                if (targetType === 'BOOL') pluginValue = parseBool(pluginValue);
                else if (targetType && IEC_RANGES[targetType]) {
                    const [min, max] = IEC_RANGES[targetType];
                    if (!Number.isInteger(pluginValue) || pluginValue < min || pluginValue > max) {
                        throw new Error(`${pluginValue} is outside output channel type ${targetRaw} range [${min}, ${max}]`);
                    }
                } else if (targetType && !IEC_NUMERIC.has(targetType)) {
                    throw new Error(`unsupported output channel type '${targetRaw}'`);
                }
            } catch (err) { this._mappingError(mapping, `output conversion failed: ${err.message}`); continue; }
            const outputKey = `${mapping.channelId}:${mapping.variable}`;
            if (Object.is(this.lastOutputValues.get(outputKey), pluginValue)) continue;
            try {
                if (this.pluginHost.sendAct(mapping.channelId, pluginValue)) this.lastOutputValues.set(outputKey, pluginValue);
            } catch (err) { this._mappingError(mapping, `output command failed: ${err.message}`); }
        }
    }

    _mappingError(mapping, message) {
        const key = `${mapping.channelId}:${mapping.variable}:${message}`;
        if (this.mappingErrors.includes(key)) return;
        this.mappingErrors.push(key);
        console.warn(`[I/O Mapping] channel=${mapping.channelId} variable=${mapping.variable}: ${message}`);
    }

    getSnapshot() {
        const now = Date.now();
        return Array.from(this.values.entries()).map(([channelId, data]) => ({
            channelId, ...data, ageMs: Math.max(0, now - data.timestamp),
        }));
    }

    getMappingStatus() {
        this._refreshIfNeeded();
        return this.mappings.map(mapping => {
            const state = this._state(mapping);
            const resolved = this._resolved.get(this._mappingKey(mapping));
            return {
                channelId: String(mapping.channelId), variable: mapping.variable,
                direction: String(mapping.direction || '').toLowerCase(),
                enabled: mapping.enabled !== false, resolved: !!resolved,
                quality: state.lastAppliedQuality || 'UNKNOWN',
                ageMs: state.lastGoodAt ? Math.max(0, Date.now() - state.lastGoodAt) : null,
                error: state.lastError || this.mappingErrors.find(message => message.startsWith(`${mapping.channelId}:${mapping.variable}:`)) || null,
            };
        });
    }
}

module.exports = { IoManager };
