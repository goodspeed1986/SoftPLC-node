export function createTreeNodeMarkup({ id, label, icon, depth = 0, active = false, meta = '', ioEsc }) {
  const arg = ioEsc(JSON.stringify(id));
  return `<div class="tree-node ${active ? 'active' : ''}" data-node-id="${ioEsc(id)}" style="padding-left:${7 + depth * 2}px" onclick="selectTreeNode(${arg})" oncontextmenu="openTreeMenu(event,${arg})"><span class="tree-caret">${depth ? '' : '›'}</span><span class="tree-icon">${icon}</span><span class="tree-label">${ioEsc(label)}</span>${meta ? `<span class="tree-count">${ioEsc(meta)}</span>` : ''}</div>`;
}
