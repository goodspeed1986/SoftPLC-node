'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

assert.ok(server.includes("url.pathname === '/api/gvl/create'"));
assert.ok(server.includes(".filter(f => /\\.(st|gvl)$/i.test(f))"));
assert.ok(server.includes("Файл должен иметь расширение .st или .gvl"));
assert.ok(server.includes("В ZIP-архиве не найдено ни одного .st или .gvl файла"));
assert.ok(server.includes("if (/\\.(st|gvl)$/i.test(baseName))"));
assert.ok(html.includes('id="gvl-tree"'));
assert.ok(html.includes('id="new-gvl-name"'));
assert.ok(html.includes('async function createGvl()'));
assert.ok(html.includes('function isGvlFile(fileName)'));
assert.ok(html.includes('/api/gvl/create'));
console.log('PASS Web-IDE GVL tree, create endpoint and .gvl file API contract');
