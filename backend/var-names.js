'use strict';
// The native runtime knows variables by full IEC path only; the UI and drivers
// also use short names. Both are accepted here, case-insensitively.
const cache = new WeakMap();

function resolveVariable(meta, name) {
    if (!meta) return null;
    let map = cache.get(meta);
    if (!map) {
        map = new Map();
        const registry = meta.variableRegistry || [];
        for (const v of registry) map.set(String(v.name).toUpperCase(), v);
        for (const v of registry) map.set(String(v.fullPath).toUpperCase(), v); // full path wins
        cache.set(meta, map);
    }
    return map.get(String(name || '').trim().toUpperCase()) || null;
}

module.exports = { resolveVariable };
