'use strict';

/**
 * Match a runtime variable against a client POU subscription.
 * Compiler metadata uses ownerType/scopeKind and full IEC paths; the client
 * subscribes by POU type plus declared variable and FB instance names.
 */
function variableMatchesSubscription(variable, subscription) {
    if (!subscription) return false;
    const name = String(variable.name || '').toLowerCase();
    const fullPath = String(variable.fullPath || name).toLowerCase();
    const owner = String(variable.pouName || variable.ownerType || '').toLowerCase();
    const pouName = String(subscription.pouName || '').toLowerCase();
    const pathParts = fullPath.split('.').filter(Boolean);
    const pathHasPou = !!pouName && pathParts.includes(pouName);
    const instances = (subscription.instancePaths || []).map(x => String(x).toLowerCase()).filter(Boolean);
    const programInstances = (subscription.programInstances || []).map(x => String(x).toLowerCase()).filter(Boolean);
    const pathHasProgramInstance = programInstances.some(instance => pathParts.includes(instance));
    if (pouName && (owner === pouName || owner.endsWith('.' + pouName) || pathHasPou || pathHasProgramInstance)) return true;

    // If compiler metadata identifies another owner and neither the POU nor
    // its configured program-instance path is present, reject same-name locals.
    if (pouName && owner && !pathHasPou && !pathHasProgramInstance) return false;

    const exact = new Set((subscription.variableNames || []).map(x => String(x).toLowerCase()));
    if (exact.has(name) || exact.has(fullPath)) return true;
    for (const item of exact) {
        if (name.endsWith('.' + item) || fullPath.endsWith('.' + item)) return true;
    }
    for (const prefix of instances) {
        if (name === prefix || name.startsWith(prefix + '.') || name.startsWith(prefix + '_') ||
            fullPath === prefix || fullPath.startsWith(prefix + '.') || fullPath.startsWith(prefix + '_')) return true;
        if (name.includes('.' + prefix + '.') || fullPath.includes('.' + prefix + '.')) return true;
    }
    return false;
}

module.exports = { variableMatchesSubscription };
