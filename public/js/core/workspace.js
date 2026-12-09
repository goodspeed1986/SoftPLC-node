// Central visibility policy: hidden must be applied consistently to both editor panes.
export function applyWorkspaceVisibility(mode) {
  const editor = mode === 'editor';
  const declarations = document.querySelector('.declarations');
  const code = document.querySelector('.code-pane');
  const workspace = document.getElementById('object-workspace');
  if (declarations) declarations.hidden = !editor;
  if (code) code.hidden = !editor;
  if (workspace) workspace.hidden = editor;
}
