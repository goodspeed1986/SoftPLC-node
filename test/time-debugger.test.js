const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseVariablesCsv, generateCRuntime, createMemoryBridge } = require('../codegen');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-time-'));
const csvPath = path.join(tmp, 'VARIABLES.csv');
const cPath = path.join(tmp, 'plc_runtime.c');

fs.writeFileSync(csvPath, [
  '// Programs',
  '0;STD_CONF.STD_RESSOURCE.MAININST;PRG_CONVEYOR;',
  '// Variables',
  '0;FB;STD_CONF.STD_RESSOURCE.MAININST;STD_CONF.STD_RESSOURCE.MAININST;PRG_CONVEYOR;;',
  '1;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.EN;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.EN;BOOL;BOOL;',
  '2;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.ENO;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.ENO;BOOL;BOOL;',
  '3;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.IN;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.IN;BOOL;BOOL;',
  '4;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.PT;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.PT;TIME;TIME;',
  '5;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.Q;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.Q;BOOL;BOOL;',
  '6;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.ET;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.ET;TIME;TIME;',
  '7;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.STATE;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.STATE;SINT;SINT;',
  '8;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.PREV_IN;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.PREV_IN;BOOL;BOOL;',
  '9;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.CURRENT_TIME;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.CURRENT_TIME;TIME;TIME;',
  '10;VAR;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.START_TIME;STD_CONF.STD_RESSOURCE.MAININST.TIMER1.START_TIME;TIME;TIME;',
  '10000000'
].join('\n'), 'utf8');

const meta = parseVariablesCsv(csvPath);
const timerFields = meta.outputs.filter(v => v.fullPath.includes('.TIMER1.'));
assert.deepStrictEqual(timerFields.map(v => v.rawName).sort(), ['ET', 'IN', 'PT', 'Q']);
assert.strictEqual(timerFields.filter(v => v.isTime).length, 2);
assert(meta.variableRegistry.filter(v => v.isTime).every(v => v.readOnly && v.displayUnit === 'ms'));
assert(!meta.inputs.some(v => v.isTime));

const pt = meta.outputs.find(v => v.rawName === 'PT');
const et = meta.outputs.find(v => v.rawName === 'ET');
generateCRuntime(meta, cPath);
const c = fs.readFileSync(cPath, 'utf8');
assert(c.includes(`shm->${pt.cField}_sec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.PT,)).tv_sec;`));
assert(c.includes(`shm->${pt.cField}_nsec = (int64_t)(__GET_VAR(STD_RESSOURCE__MAININST.TIMER1.PT,)).tv_nsec;`));
assert(!c.includes('\\\\n        shm->'));
assert(!/state_var_out_\d+_sec/.test(c));
assert(!c.includes('TIMER1.CURRENT_TIME'));
assert(!c.includes('TIMER1.START_TIME'));
assert(!c.includes('TIMER1.STATE'));
assert(!c.includes('TIMER1.PREV_IN'));
assert(!c.includes('IEC_TIME state_'));

const bridge = createMemoryBridge(meta, {
  plc_shm_lock() {},
  plc_shm_unlock() {}
});
const dv = new DataView(bridge.sab);
dv.setBigInt64(pt.offsetSec, 2n, true);
dv.setBigInt64(pt.offsetNsec, 250000000n, true);
dv.setBigInt64(et.offsetSec, 0n, true);
dv.setBigInt64(et.offsetNsec, 123456789n, true);
const outputs = bridge.readOutputs();
assert.strictEqual(outputs[pt.name], '2250 ms');
assert.strictEqual(outputs[et.name], '123.456 ms');

const snapshot = bridge.readStateSnapshot();
assert(!Object.keys(snapshot).some(k => k.endsWith('.PT') || k.endsWith('.ET')));
assert(!Object.keys(bridge.readRetainSnapshot()).some(k => k.endsWith('_PT') || k.endsWith('_ET')));

console.log('PASS IEC TIME read-only bridge, millisecond formatting, TON public fields and internal-field filtering');
fs.rmSync(tmp, { recursive: true, force: true });
