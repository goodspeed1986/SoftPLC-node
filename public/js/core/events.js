// Bind editor input once; rendering is deliberately not tied to WebSocket repaint cycles.
export function bindEditorEvents({ $, handleEditorKeydown, markProjectDirty, saveCurrentToMemory, renderDeclarations, syncEditorScroll, syncDeclarationScroll, highlightStructuredText }) {
  const editor = $('editor'), declarations = $('declaration-editor');
  editor.addEventListener('keydown', handleEditorKeydown);
  editor.addEventListener('input', () => { markProjectDirty(); highlightStructuredText(editor.value, $('editor-highlight'), 'code'); saveCurrentToMemory(); renderDeclarations(); });
  editor.addEventListener('scroll', syncEditorScroll);
  declarations.addEventListener('keydown', handleEditorKeydown);
  declarations.addEventListener('input', () => { markProjectDirty(); highlightStructuredText(declarations.value, $('decl-highlight'), 'declarations'); saveCurrentToMemory(); renderDeclarations(); });
  declarations.addEventListener('scroll', syncDeclarationScroll);
}
