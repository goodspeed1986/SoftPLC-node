#!/usr/bin/env python3
# Patch the declaration/watch panel in SoftPLC's index.html.
# Run from the project root: python3 apply_softplc_frontend_patch.py [path/to/index.html]
from pathlib import Path
import sys

target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("index.html")
if not target.is_file():
    raise SystemExit(f"ERROR: cannot find {target}. Run from the project root or pass index.html path.")

html = target.read_text(encoding="utf-8")
start_marker = "    function parseDeclarations(){"
end_marker = "\n\n\n    let ioMappingData"

if "function getIecDefaultValue(" in html:
    raise SystemExit("The declaration-panel patch already appears to be installed; no changes made.")

start = html.find(start_marker)
end = html.find(end_marker, start if start >= 0 else 0)
if start < 0 or end < 0:
    raise SystemExit("ERROR: expected parseDeclarations()/renderDeclarations() block was not found. File was not changed.")

replacement = r'''    // Remove IEC comments without treating comment markers inside quoted strings as comments.
    function stripIecComments(source) {
      return source
        .replace(/\(\*[\s\S]*?\*\)/g, ' ')
        .replace(/\/\/[^\r\n]*/g, ' ');
    }

    // Split at a delimiter only when it is outside strings and nested IEC expressions.
    function splitIecTopLevel(source, delimiter) {
      const out = [];
      let start = 0, quote = '', depthParen = 0, depthBracket = 0;
      for (let i = 0; i < source.length; i++) {
        const ch = source[i];
        if (quote) {
          if (ch === quote && source[i + 1] === quote) { i++; continue; }
          if (ch === quote) quote = '';
          continue;
        }
        if (ch === "'" || ch === '"') { quote = ch; continue; }
        if (ch === '(') depthParen++;
        else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
        else if (ch === '[') depthBracket++;
        else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
        else if (ch === delimiter && depthParen === 0 && depthBracket === 0) {
          out.push(source.slice(start, i));
          start = i + 1;
        }
      }
      out.push(source.slice(start));
      return out;
    }

    function getIecDefaultValue(type) {
      const t = String(type || '').trim().toUpperCase();
      if (/^(BOOL)$/.test(t)) return 'FALSE';
      if (/^(REAL|LREAL)$/.test(t)) return '0.0';
      if (/^(SINT|INT|DINT|LINT|USINT|UINT|UDINT|ULINT|BYTE|WORD|DWORD|LWORD)$/.test(t)) return '0';
      if (/^(STRING|WSTRING|CHAR|WCHAR)(\s*\[.*\])?$/.test(t)) return "''";
      if (/^(TIME|LTIME)$/.test(t)) return 'T#0ms';
      // Do not invent values for user-defined, array, structure, reference or date/time types.
      return '— (ожидает runtime)';
    }

    function getRuntimeVariablePath(variable) {
      return String(variable?.fullPath || variable?.name || variable?.rawName || '');
    }

    function parseDeclarations() {
      const active = files.find(f => f.name === currentFile);
      if (!active) return [];
      const source = stripIecComments(active.content || '');
      const lines = source.split(/\r?\n/);
      const declarations = [];
      let block = '';
      let statement = '';

      const flushStatement = raw => {
        const text = raw.trim();
        if (!text) return;
        const colonParts = splitIecTopLevel(text, ':');
        if (colonParts.length < 2) return;

        const namesPart = colonParts.shift().trim();
        const declarationPart = colonParts.join(':').trim();
        const addressMatch = namesPart.match(/\bAT\s+(%[IQM][XBWD]?\d+(?:\.\d+)*)/i);
        const names = namesPart.replace(/\bAT\s+%[IQM][XBWD]?\d+(?:\.\d+)*/i, '').trim()
          .split(',').map(x => x.trim()).filter(Boolean);
        if (!names.length) return;

        let typeText = declarationPart;
        let init = null;
        const initAt = declarationPart.indexOf(':=');
        if (initAt >= 0) {
          typeText = declarationPart.slice(0, initAt).trim();
          init = declarationPart.slice(initAt + 2).trim() || null;
        }
        const type = typeText.replace(/\s+/g, ' ').trim();
        if (!type) return;

        for (const name of names) declarations.push({
          name, address: addressMatch?.[1] || '—', type, init, block
        });
      };

      for (const line of lines) {
        const header = line.match(/^\s*(VAR(?:_[A-Z]+)?(?:\s+(?:CONSTANT|RETAIN|NON_RETAIN))?)\b/i);
        if (header) {
          block = header[1].toUpperCase().replace(/\s+/g, ' ');
          const remainder = line.slice(header[0].length).trim();
          if (remainder && !/^END_VAR\b/i.test(remainder)) statement += ' ' + remainder;
          continue;
        }
        if (/^\s*END_VAR\b/i.test(line)) {
          for (const part of splitIecTopLevel(statement, ';')) flushStatement(part);
          statement = '';
          block = '';
          continue;
        }
        if (!block) continue;
        statement += ' ' + line.trim();
        const parts = splitIecTopLevel(statement, ';');
        if (parts.length > 1) {
          for (let i = 0; i < parts.length - 1; i++) flushStatement(parts[i]);
          statement = parts[parts.length - 1];
        }
      }
      if (block && statement.trim()) flushStatement(statement);
      return declarations;
    }

    function renderDeclarations() {
      const declarations = parseDeclarations();
      const body = document.getElementById('declaration-body');
      const count = document.getElementById('decl-count');
      const runtime = Array.isArray(liveVariables) ? liveVariables : [];
      const file = files.find(f => f.name === currentFile);
      const fileBase = String(currentFile || '').replace(/\.[^.]+$/, '');
      const source = stripIecComments(file?.content || '');
      const pouMatch = source.match(/\b(?:PROGRAM|FUNCTION_BLOCK|FUNCTION)\s+([A-Za-z_][A-Za-z0-9_]*)/i);
      const pouName = pouMatch?.[1] || '';
      const isGvl = typeof isGvlFile === 'function' && isGvlFile(currentFile || '');

      const runtimePath = v => getRuntimeVariablePath(v);
      const findRuntime = name => {
        const exact = runtime.find(v => runtimePath(v) === name || v.name === name || v.rawName === name);
        if (exact) return exact;
        const suffix = runtime.filter(v => {
          const path = runtimePath(v);
          return path === name || path.endsWith('.' + name) || path.endsWith('/' + name);
        });
        return suffix.length === 1 ? suffix[0] : null;
      };

      const rows = declarations.map(d => ({ declaration: d, variable: findRuntime(d.name), name: d.name }));
      const known = new Set(rows.map(r => r.name));
      const scopeNames = [pouName, fileBase, fileBase.replace(/^GVL_/i, '')].filter(Boolean);
      const extras = runtime.filter(v => {
        const path = runtimePath(v);
        if (!path || known.has(v.name) || known.has(path)) return false;
        const belongsToScope = scopeNames.some(scope =>
          path.startsWith(scope + '.') || path.startsWith(scope + '/') || path.startsWith(scope + '_')
        );
        const globalClass = /GLOBAL|VAR_GLOBAL/i.test(String(v.varClass || v.class || ''));
        return belongsToScope || (isGvl && globalClass);
      });

      for (const variable of extras) {
        const path = runtimePath(variable);
        const name = variable.rawName || path.split(/[./]/).pop() || variable.name;
        if (!known.has(name)) {
          rows.push({
            name, variable,
            declaration: {
              name, address: variable.address || '—',
              type: variable.iecType || variable.type || '?',
              init: null, block: variable.varClass || (isGvl ? 'VAR_GLOBAL' : 'RUNTIME')
            }
          });
          known.add(name);
        }
      }

      count.textContent = `${rows.length} variables · live values`;
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="6" class="hint">В выбранном POU/GVL объявления не найдены. Проверьте исходник или runtime registry.</td></tr>';
        return;
      }

      body.innerHTML = rows.map(({ declaration: d, variable: v, name }) => {
        const type = String(v?.iecType || v?.type || d.type || '?').toUpperCase();
        const hasLiveValue = !!v && Object.prototype.hasOwnProperty.call(v, 'value') && v.value !== undefined;
        const displayValue = hasLiveValue ? v.value : (d.init ?? getIecDefaultValue(type));
        const valueHtml = type === 'BOOL' && hasLiveValue
          ? `<span class="${displayValue ? 'b-true' : 'b-false'}">${displayValue ? 'TRUE' : 'FALSE'}</span>`
          : `<span class="${hasLiveValue ? 'value-cell' : ''}" style="${hasLiveValue ? '' : 'color:#71829b'}">${ioEsc(displayValue)}</span>`;
        const retain = v?.isRetain || /RETAIN/i.test(d.block)
          ? '<span class="b-retain"> RETAIN</span>' : '';
        const controls = v
          ? `<button class="${v.forced ? 'warn' : ''}" onclick='forceVar(${JSON.stringify(v.name || name)},${JSON.stringify(type)},${JSON.stringify(v.value)},${!!v.forced})'>${v.forced ? 'UNFORCE' : 'FORCE'}</button> <button onclick='writeVar(${JSON.stringify(v.name || name)},${JSON.stringify(type)},${JSON.stringify(v.value)})'>WRITE</button>`
          : '—';
        const block = String(d.block || 'RUNTIME').replace('VAR_', '');
        return `<tr><td>${ioEsc(name)}${retain}</td><td>${ioEsc(block)}</td><td>${ioEsc(type)}</td><td>${ioEsc(d.address || v?.address || '—')}</td><td>${valueHtml}</td><td>${controls}</td></tr>`;
      }).join('');
    }'''

new_html = html[:start] + replacement + html[end:]
backup = target.with_suffix(target.suffix + ".bak")
backup.write_text(html, encoding="utf-8")
target.write_text(new_html, encoding="utf-8")
print(f"Patched: {target}")
print(f"Backup:  {backup}")
