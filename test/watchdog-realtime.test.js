'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, fork } = require('node:child_process');
const { PlcSupervisor } = require('../backend/plc-supervisor');
const { parseVariablesCsv, generateCRuntime } = require('../backend/codegen');

test('supervisor stops polling when scans stop and resumes afterwards', async () => {
    let time = 0, seq = 0;
    const calls = [];
    const engine = { isRunning: true, isPaused: false, bridge: { readDiagnostics: () => ({ outSeq: seq }) } };
    const pluginManager = { plugins: new Map(), heartbeat: () => calls.push('beat'),
        stopAll: async () => calls.push('stop'), startAll: async () => calls.push('start') };
    const s = new PlcSupervisor({ engine, pluginManager, timeoutMs: 1000, now: () => time, log: { error() {}, warn() {} } });
    const step = async advance => { time += 500; if (advance) seq++; calls.length = 0; s.check(); await s.queue; return calls.join(); };
    assert.equal(await step(true), 'beat');
    assert.equal(await step(false), 'beat');   // 500 мс без скана: ещё в пределах
    assert.equal(await step(false), 'beat');
    assert.equal(await step(false), 'stop');   // зависание
    assert.equal(await step(false), '');       // heartbeat не отправляется
    assert.equal(await step(true), 'beat,start'); // возобновление
});

test('plugin process exits by itself when heartbeats stop', { timeout: 10000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-beat-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const api = JSON.stringify(path.join(__dirname, '../backend/intrascada-pluginapi'));
    fs.writeFileSync(path.join(dir, 'child.js'), `require(${api})(); setInterval(() => {}, 20); process.send('ready');`);
    const child = fork(path.join(dir, 'child.js'), [], { stdio: 'ignore' });
    t.after(() => child.kill());
    await new Promise(resolve => child.once('message', resolve));
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.send({ type: 'softplc:heartbeat', timeoutMs: 200 });
    assert.equal(await exited, 3);
});

const canBuild = process.platform === 'linux' && spawnSync('gcc', ['--version']).status === 0;
test('generated scan thread runs and reports real-time settings', { skip: !canBuild }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-rt-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = (name, text) => fs.writeFileSync(path.join(dir, name), text);
    const root = 'STD_CONF.STD_RESSOURCE.MAININST';
    file('VARIABLES.csv', `0;${root};MAIN;\n0;FB;${root};${root};MAIN;;0;\n1;VAR;${root}.N;${root}.N;DINT;DINT;0;\n`);
    const meta = parseVariablesCsv(path.join(dir, 'VARIABLES.csv'), new Set(), [], {});
    meta.generation = 1;
    generateCRuntime(meta, path.join(dir, 'plc_runtime.c'), { generation: 1 });
    file('iec_std_lib.h', `#pragma once
#include <stdint.h>
#include <time.h>
typedef uint8_t BOOL; typedef struct timespec IEC_TIME;
#define __BOOL_LITERAL(v) (v)
#define TRUE 1
#define FALSE 0
#define __IEC_FORCE_FLAG 0x02
`);
    file('POUS.h', '#pragma once\n#include "iec_std_lib.h"\ntypedef struct { int32_t value; uint8_t flags; } D;\ntypedef struct { D N; } MAIN;\n');
    file('STD_CONF.h', '#include "POUS.h"\n');
    file('main.c', `#include <stdio.h>
#include <unistd.h>
#include "plc_shm.h"
#include "POUS.h"
MAIN STD_RESSOURCE__MAININST;
IEC_TIME __CURRENT_TIME;
unsigned long long common_ticktime__ = 10000000ULL;
void config_init__(void) {}
void config_run__(unsigned long tick) { (void)tick; STD_RESSOURCE__MAININST.N.value++; }
extern void plc_start(void *, unsigned long); extern void plc_stop(void); extern int plc_rt_status(void);
static union { uint64_t align; uint8_t b[${meta.totalSize}]; } m;
int main(void) {
  PlcSharedMemory *h = (PlcSharedMemory *)m.b;
  h->magic = PLC_SHM_MAGIC; h->abi_version = 2; h->header_size = 64; h->total_size = sizeof m.b;
  h->descriptor_count = plc_variable_descriptor_count; h->generation = plc_shm_generation;
  plc_start(m.b, 0); usleep(150000);
  int flags = plc_rt_status(); plc_stop();
  printf("%d %d", STD_RESSOURCE__MAININST.N.value, flags);
  return 0;
}
`);
    const cc = spawnSync('gcc', ['-std=gnu11', '-I.', 'main.c', 'plc_runtime.c', 'plc_shm.c', 'plc_variables.c', '-lpthread', '-o', 'run'], { cwd: dir, encoding: 'utf8' });
    assert.equal(cc.status, 0, cc.stderr);
    const run = spawnSync(path.join(dir, 'run'), { encoding: 'utf8', timeout: 5000 });
    assert.equal(run.status, 0, run.stderr);
    const [scans, flags] = run.stdout.split(' ').map(Number);
    t.diagnostic(`scans=${scans} rtFlags=${flags}`);
    assert.ok(scans >= 5, 'scan thread did not run');
    assert.ok(flags & 4, 'priority inheritance is not active');
});
