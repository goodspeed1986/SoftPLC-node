// Central visibility policy: non-editor workspaces must not reserve any editor area.
export function applyWorkspaceVisibility(mode) {
  const editor = mode === 'editor';
  const stack = document.querySelector('.editor-stack');
  const declarations = document.querySelector('.declarations');
  const splitter = document.getElementById('decl-splitter');
  const code = document.querySelector('.code-pane');
  const breadcrumb = document.querySelector('.editor-breadcrumb');
  const workspace = document.getElementById('object-workspace');
  if (stack) stack.hidden = !editor;
  if (declarations) declarations.hidden = !editor;
  if (splitter) splitter.hidden = !editor;
  if (code) code.hidden = !editor;
  if (breadcrumb) breadcrumb.hidden = !editor;
  if (workspace) workspace.hidden = editor;
}
