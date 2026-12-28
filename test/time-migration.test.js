'use strict';
// TIME проходит настоящий путь: старый C -> JS-мост -> новый C.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseVariablesCsv, generateCRuntime, createMemoryBridge } = require('../backend/codegen');

const skip = spawnSync('gcc', ['--version']).status !== 0 || process.platform === 'win32';
const ROOT = 'STD_CONF.STD_RESSOURCE.MAININST';

function build(dir, generation) {
    fs.mkdirSync(dir);
    const file = (name, text) => fs.writeFileSync(path.join(dir, name), text);
    const vars = [['START_TIME', 'TIME', false], ['PRESET', 'TIME', true]];
    if (generation > 1) vars.unshift(['ADDED', 'DINT', false]); // раскладка меняется
    file('VARIABLES.csv', `0;${ROOT};MAIN;\n0;FB;${ROOT};${ROOT};MAIN;;0;\n` +
        vars.map(([n, t], i) => `${i + 1};VAR;${ROOT}.${n};${ROOT}.${n};${t};${t};0;\n`).join(''));
    const meta = parseVariablesCsv(path.join(dir, 'VARIABLES.csv'), new Set(['PRESET']), vars.map(([name, iecType, isRetain]) =>
        ({ name, iecType, isRetain, declarationKind: 'VAR', pouName: 'MAIN', pouKind: 'PROGRAM', scopeKind: 'pou' })), {});
    meta.generation = generation;
    generateCRuntime(meta, path.join(dir, 'plc_runtime.c'), { generation });
    const bridge = createMemoryBridge(meta, {
        plc_shm_lock() {}, plc_shm_unlock() {},
        plc_shm_get_abi_version: () => 2, plc_shm_get_header_size: () => 64,
        plc_shm_get_generation: () => generation, plc_shm_get_descriptor_count: () => meta.outputs.length,
        plc_shm_get_required_size: () => meta.totalSize, plc_shm_validate: () => 1
    });
    file('iec_std_lib.h', `#pragma once
#include <stdint.h>
typedef uint8_t BOOL; typedef struct { long tv_sec; long tv_nsec; } IEC_TIME;
#define __BOOL_LITERAL(v) (v)
#define TRUE 1
#define FALSE 0
#define __IEC_FORCE_FLAG 0x02
`);
    file('POUS.h', `#pragma once
#include "iec_std_lib.h"
typedef struct { IEC_TIME value; uint8_t flags; } T;
typedef struct { int32_t value; uint8_t flags; } D;
typedef struct { D ADDED; T START_TIME; T PRESET; } MAIN;
`);
    file('STD_CONF.h', '#include "POUS.h"\n');
    // set: задать значения; restore: применить восстановление. Затем печать и дамп памяти.
    file('main.c', `#include <stdio.h>
#include <string.h>
#include "plc_shm.h"
#include "POUS.h"
MAIN STD_RESSOURCE__MAININST;
static union { uint64_t align; uint8_t bytes[${meta.totalSize}]; } m;
int main(int argc, char **argv) {
  FILE *f = fopen("in", "rb");
  if (!f || fread(m.bytes, 1, sizeof m.bytes, f) != sizeof m.bytes) return 2;
  fclose(f);
  plc_shm_attach(m.bytes);
  if (!plc_shm_header()) return 1;
  if (argc > 1) {
    STD_RESSOURCE__MAININST.START_TIME.value = (IEC_TIME){1000, 250000000};
    STD_RESSOURCE__MAININST.PRESET.value = (IEC_TIME){90, 0};
  }
  plc_shm_apply_initial_state();
  plc_shm_publish_outputs();
  f = fopen("out", "wb"); fwrite(m.bytes, 1, sizeof m.bytes, f); fclose(f);
  printf("%ld.%09ld %ld", STD_RESSOURCE__MAININST.START_TIME.value.tv_sec,
    STD_RESSOURCE__MAININST.START_TIME.value.tv_nsec, STD_RESSOURCE__MAININST.PRESET.value.tv_sec);
  return 0;
}
`);
    const cc = spawnSync('gcc', ['-std=gnu11', '-I.', 'main.c', 'plc_shm.c', 'plc_variables.c', '-lpthread', '-o', 'run'], { cwd: dir, encoding: 'utf8' });
    assert.equal(cc.status, 0, cc.stderr);
    const run = (...args) => {
        fs.writeFileSync(path.join(dir, 'in'), bridge.sharedBuf);
        const r = spawnSync(path.join(dir, 'run'), args, { cwd: dir, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        fs.readFileSync(path.join(dir, 'out')).copy(bridge.sharedBuf);
        return r.stdout;
    };
    return { bridge, run };
}

function workdir(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-time-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('TIME values survive Online Change into a new layout', { skip }, t => {
    const dir = workdir(t);
    const before = build(path.join(dir, 'v1'), 1);
    before.run('set');
    const after = build(path.join(dir, 'v2'), 2);
    after.bridge.writeStateSnapshot(before.bridge.readStateSnapshot());
    assert.equal(after.run(), '1000.250000000 90');
});

test('RETAIN TIME survives a JSON round trip and a cold start', { skip }, t => {
    const dir = workdir(t);
    const before = build(path.join(dir, 'v1'), 1);
    before.run('set');
    const saved = JSON.parse(JSON.stringify(before.bridge.readRetainSnapshot()));
    const after = build(path.join(dir, 'v2'), 2);
    after.bridge.restoreRetain(saved);
    assert.equal(after.run(), '0.000000000 90'); // START_TIME не RETAIN
});
