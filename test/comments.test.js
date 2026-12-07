'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bundleStProject, stripStComments, formatCompilerErrors } = require('../bundler');

const source = [
    'PROGRAM PRG_COMMENT_TEST',
    'VAR',
    '    message : STRING := \'not // a comment (* either *)\'; // trailing comment',
    '    other : STRING := "also // text";',
    'END_VAR',
    '(* block comment',
    '   (* nested comment *)',
    '*)',
    '(* comment between tokens *) message := \'ok\';',
    'END_PROGRAM'
].join('\n');

const stripped = stripStComments(source);
assert.equal(stripped.length, source.length, 'comment stripping must preserve character offsets');
assert.equal(stripped.split('\n').length, source.split('\n').length, 'comment stripping must preserve line count');
assert.match(stripped, /not \/\/ a comment \(\* either \*\)/, 'comment markers inside strings must remain');
assert.match(stripped, /also \/\/ text/, 'double-quoted strings must remain intact');
assert.doesNotMatch(stripped, /trailing comment|block comment|nested comment|comment between tokens/);
assert.throws(() => stripStComments('PROGRAM P\n(* missing'), /Незакрытый комментарий.*строка 2/);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-comments-'));
const project = path.join(tmp, 'project');
const work = path.join(tmp, 'work');
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(work, { recursive: true });
try {
    fs.writeFileSync(path.join(project, 'config.st'), `(* configuration header *)\nCONFIGURATION C\n// config line comment\nRESOURCE R ON PLC\nEND_RESOURCE\nEND_CONFIGURATION\n`);
    fs.writeFileSync(path.join(project, 'PRG_Main.st'), source);
    const bundlePath = path.join(work, 'bundle.st');
    const result = bundleStProject(project, bundlePath);
    const bundle = fs.readFileSync(bundlePath, 'utf8');
    assert.doesNotMatch(bundle, /configuration header|config line comment|trailing comment|block comment|nested comment|comment between tokens/);
    assert.match(bundle, /not \/\/ a comment \(\* either \*\)/);
    assert.equal(bundle.split('\n').length, source.split('\n').length + 6,
        'bundle line count must remain stable relative to source segments');
    const entry = result.lineMap.find(x => x.relPath === 'PRG_Main.st');
    assert.ok(entry);
    const mapped = formatCompilerErrors(`bundle.st:${entry.startLine + 8}: error`, result.lineMap);
    assert.match(mapped, /PRG_Main\.st:9: error/);
    console.log('PASS IEC comment stripping, string preservation, nested comments and line mapping');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
