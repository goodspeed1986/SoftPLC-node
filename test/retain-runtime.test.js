'use strict';
// Исполняет сгенерированный C: JS-мост пишет входы, C-сканы применяют их.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseVariablesCsv, generateCRuntime, createMemoryBridge } = require('../backend/codegen');

const hasGcc = spawnSync('gcc', ['--version']).status === 0;

test('RETAIN is restored once and inputs are applied only when written', { skip: !hasGcc || process.platform === 'win32' }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-retain-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = (name, text) => fs.writeFileSync(path.join(dir, name), text);
    const root = 'STD_CONF.STD_RESSOURCE.MAININST';
    const vars = [['COUNTER', 'DINT', 'VAR', true], ['CMD', 'DINT', 'VAR_INPUT', false], ['UNTOUCHED', 'DINT', 'VAR_INPUT', false]];
    file('VARIABLES.csv', `0;${root};MAIN;\n0;FB;${root};${root};MAIN;;0;\n` +
        vars.map(([n, type], i) => `${i + 1};VAR;${root}.${n};${root}.${n};${type};${type};0;\n`).join(''));
    const meta = parseVariablesCsv(path.join(dir, 'VARIABLES.csv'), new Set(['COUNTER']), vars.map(([name, iecType, declarationKind, isRetain]) =>
        ({ name, iecType, declarationKind, isRetain, pouName: 'MAIN', pouKind: 'PROGRAM', scopeKind: 'pou', direction: declarationKind === 'VAR_INPUT' ? 'input' : 'internal' })), {});
    meta.generation = 1;
    generateCRuntime(meta, path.join(dir, 'plc_runtime.c'), { generation: 1 });

    // Та же раскладка заголовка и проверка, что и у native-библиотеки.
    const fns = {
        plc_shm_lock() {}, plc_shm_unlock() {},
        plc_shm_get_abi_version: () => 2, plc_shm_get_header_size: () => 64,
        plc_shm_get_generation: () => 1, plc_shm_get_descriptor_count: () => meta.outputs.length,
        plc_shm_get_required_size: () => meta.totalSize, plc_shm_validate: () => 1
    };
    const bridge = createMemoryBridge(meta, fns);
    const key = name => meta.inputs.concat(meta.outputs).find(f => f.fullPath.endsWith('.' + name)).name;
    const frames = [];
    const frame = values => {
        bridge.writeInputs(values);
        frames.push(Buffer.from(bridge.sharedBuf));
        for (const f of meta.outputs) bridge.sharedBuf[f.writeFlagOffset] = 0; // C забрал команду
    };
    frame({ [key('COUNTER')]: 100 }); // восстановление RETAIN при старте
    frame({ [key('CMD')]: 5 });
    frame({ [key('CMD')]: 6 });
    frame({ [key('CMD')]: 6 });
    frames.forEach((data, i) => fs.writeFileSync(path.join(dir, `frame${i}`), data));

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
typedef struct { int32_t value; uint8_t flags; } D;
typedef struct { D COUNTER; D CMD; D UNTOUCHED; } MAIN;
`);
    file('STD_CONF.h', '#include "POUS.h"\n');
    file('main.c', `#include <stdio.h>
#include <string.h>
#include "plc_shm.h"
#include "POUS.h"
MAIN STD_RESSOURCE__MAININST;
static union { uint64_t align; uint8_t bytes[${meta.totalSize}]; } m;
static void load(int i) {
  char name[16]; snprintf(name, sizeof name, "frame%d", i);
  FILE *f = fopen(name, "rb");
  if (!f || fread(m.bytes, 1, sizeof m.bytes, f) != sizeof m.bytes) return;
  fclose(f);
}
int main(void) {
  STD_RESSOURCE__MAININST.UNTOUCHED.value = 7;
  load(0); plc_shm_attach(m.bytes);
  if (!plc_shm_header()) return 1;
  plc_shm_apply_inputs(); plc_shm_apply_online_writes();
  for (int i = 1; i < ${frames.length}; i++) {
    load(i);
    plc_shm_before_cycle();
    STD_RESSOURCE__MAININST.COUNTER.value++;
    plc_shm_after_cycle();
  }
  printf("%d %d %d", (int)STD_RESSOURCE__MAININST.COUNTER.value,
    (int)STD_RESSOURCE__MAININST.CMD.value, (int)STD_RESSOURCE__MAININST.UNTOUCHED.value);
  return 0;
}
`);
    const build = spawnSync('gcc', ['-std=gnu11', '-I.', 'main.c', 'plc_shm.c', 'plc_variables.c', '-lpthread', '-o', 'run'], { cwd: dir, encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const run = spawnSync(path.join(dir, 'run'), { cwd: dir, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, '103 6 7'); // COUNTER, CMD, UNTOUCHED
});
