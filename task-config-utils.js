'use strict';

/**
 * Return a valid IEC PROGRAM instance identifier unique within one RESOURCE.
 * `usedNames` may contain original-case or lowercase identifiers.
 */
function makeTaskInstanceName(taskName, programName, usedNames = new Set()) {
    const clean = value => String(value || '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z_]+/, '_') || 'PLC';
    const base = `Inst_${clean(taskName)}_${clean(programName)}`;
    const used = new Set(Array.from(usedNames || [], x => String(x).toLowerCase()));
    if (!used.has(base.toLowerCase())) return base;
    let index = 2;
    while (used.has(`${base}_${index}`.toLowerCase())) index++;
    return `${base}_${index}`;
}

/** Merge task definitions by IEC identifier, keeping existing tasks if a client sends a partial list. */
function mergeTaskDefinitions(...groups) {
    const merged = new Map();
    for (const group of groups) {
        for (const task of Array.isArray(group) ? group : []) {
            const name = String(task?.name || '').trim();
            if (!name) continue;
            const key = name.toLowerCase();
            merged.set(key, { ...(merged.get(key) || {}), ...task, name });
        }
    }
    return Array.from(merged.values());
}

/** Resolve the task list. Explicit replacement is used by the task editor when deleting tasks. */
function resolveTaskDefinitions(structureTasks, savedTasks, submittedTasks, replaceTasks = false) {
    if (replaceTasks) return mergeTaskDefinitions(Array.isArray(submittedTasks) ? submittedTasks : []);
    return mergeTaskDefinitions(structureTasks, savedTasks, submittedTasks);
}

/** Rebuild only TASK and PROGRAM instance declarations inside RESOURCE. */
function buildTaskResourceConfig(configText, tasks, bindings) {
    const resourceMatch = String(configText || '').match(/RESOURCE\s+([A-Za-z_]\w*)\s+ON\s+([A-Za-z_]\w*)\s*([\s\S]*?)END_RESOURCE/i);
    if (!resourceMatch) throw new Error('В CONFIGURATION не найден RESOURCE');
    const nonTaskLines = resourceMatch[3].split(/\r?\n/).filter(line =>
        !/^\s*TASK\s+[A-Za-z_]\w*\s*\(/i.test(line) &&
        !/^\s*PROGRAM\s+[A-Za-z_]\w*\s+WITH\s+[A-Za-z_]\w*\s*:/i.test(line)
    );
    const taskLines = tasks.map(t => `        TASK ${t.name}(INTERVAL := ${t.interval}, PRIORITY := ${t.priority});`);
    const usedInstanceNames = new Set();
    const bindingsWithInstances = bindings.map(b => {
        const requested = String(b.instanceName || '').trim();
        let instanceName = requested && /^[A-Za-z_][A-Za-z0-9_]*$/.test(requested) && !usedInstanceNames.has(requested.toLowerCase())
            ? requested
            : makeTaskInstanceName(b.taskName, b.programName, usedInstanceNames);
        if (usedInstanceNames.has(instanceName.toLowerCase())) instanceName = makeTaskInstanceName(b.taskName, b.programName, usedInstanceNames);
        usedInstanceNames.add(instanceName.toLowerCase());
        return { ...b, instanceName };
    });
    const bindingLines = bindingsWithInstances.map(b =>
        `        PROGRAM ${b.instanceName} WITH ${b.taskName} : ${b.programName};`
    );
    const body = [...nonTaskLines.filter(x => x.trim()), ...taskLines, ...bindingLines].join('\n');
    const replacement = `RESOURCE ${resourceMatch[1]} ON ${resourceMatch[2]}\n${body}\n    END_RESOURCE`;
    return { configText: String(configText).replace(resourceMatch[0], replacement), bindings: bindingsWithInstances };
}

module.exports = { makeTaskInstanceName, mergeTaskDefinitions, resolveTaskDefinitions, buildTaskResourceConfig };
