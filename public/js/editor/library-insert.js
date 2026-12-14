export function insertDeclarationIntoVarSection(source, declaration) {
  const text = String(source ?? '');
  const line = `    ${String(declaration).trim()}`;
  // Match a plain VAR block, but not VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT.
  const varBlock = /(^[\t ]*VAR(?:[\t ]+(?:CONSTANT|RETAIN|NON_RETAIN))?[\t ]*\r?\n)([\s\S]*?)(^[\t ]*END_VAR\b)/im;
  const match = varBlock.exec(text);
  if (match) {
    const body = match[2];
    const separator = body.length && !body.endsWith('\n') ? '\n' : '';
    const updatedBody = `${body}${separator}${line}\n`;
    return text.slice(0, match.index) + match[1] + updatedBody + match[3] + text.slice(match.index + match[0].length);
  }
  const block = `VAR\n${line}\nEND_VAR`;
  const trimmed = text.replace(/[\t ]+$/g, '');
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export function insertCodeOnNextLine(source, code, offset = null) {
  const text = String(source ?? '');
  const snippet = String(code ?? '').replace(/^\n+|\n+$/g, '');
  const requestedOffset = offset == null ? text.length : Number(offset);
  const safeOffset = Math.max(0, Math.min(text.length, Number.isFinite(requestedOffset) ? requestedOffset : text.length));
  const lineEnd = text.indexOf('\n', safeOffset);
  const insertAt = lineEnd === -1 ? text.length : lineEnd + 1;
  const before = text.slice(0, insertAt);
  const after = text.slice(insertAt);
  const prefix = before.length && !before.endsWith('\n') ? '\n' : '';
  const suffix = after.length ? (snippet.endsWith('\n') ? '' : '\n') : '';
  const insertion = `${prefix}${snippet}${suffix}`;
  const value = before + insertion + after;
  return { value, cursor: before.length + insertion.length };
}
