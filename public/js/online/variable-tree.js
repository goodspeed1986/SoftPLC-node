function getRuntimeName(variable) { return String(variable.fullPath || variable.name || variable.rawName || '').replace(/^\./, ''); }

function segmentsOf(value) {
  return String(value || '').split('.').map(part => part.trim()).filter(Boolean);
}

function relativePathFor(variable, scope, rootName) {
  const root = String(rootName || '').toLowerCase();
  const scopeName = String(scope || '').toLowerCase();
  const candidates = [variable.fullPath, variable.name, variable.rawName].filter(Boolean);

  for (const candidate of candidates) {
    const parts = segmentsOf(candidate);
    if (!parts.length) continue;
    const lower = parts.map(x => x.toLowerCase());
    const scopeIndex = scopeName ? lower.lastIndexOf(scopeName) : -1;
    let rootIndex = -1;
    if (scopeIndex >= 0) {
      rootIndex = lower.findIndex((part, index) => index > scopeIndex && part === root);
    }
    if (rootIndex < 0) rootIndex = lower.findIndex(part => part === root);
    if (rootIndex >= 0 && rootIndex < parts.length - 1) return parts.slice(rootIndex + 1).join('.');

    const leaf = parts[parts.length - 1];
    const leafLower = leaf.toLowerCase();
    if (leafLower.startsWith(root + '_') && leaf.length > rootName.length + 1) {
      return leaf.slice(rootName.length + 1).replace(/__/g, '.');
    }
  }
  return '';
}

export function collectRuntimeDescendants(variables, scope, rootName) {
  const result = [];
  const seen = new Set();
  for (const variable of Array.isArray(variables) ? variables : []) {
    const relativePath = relativePathFor(variable, scope, rootName);
    if (!relativePath) continue;
    const key = relativePath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ variable, relativePath });
  }
  return result.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: 'base' }));
}

export function buildRuntimeVariableTree(entries) {
  const root = { name: '', variable: null, children: new Map() };
  for (const entry of entries || []) {
    const parts = segmentsOf(entry.relativePath);
    if (!parts.length) continue;
    let node = root;
    for (const part of parts) {
      if (!node.children.has(part)) node.children.set(part, { name: part, variable: null, children: new Map() });
      node = node.children.get(part);
    }
    node.variable = entry.variable;
  }
  return root;
}

export function runtimeVariablePath(variable) {
  return getRuntimeName(variable);
}
