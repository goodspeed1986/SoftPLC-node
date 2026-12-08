const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMemoryBridge, generateCRuntime } = require('../codegen');

function makeMeta() {
  const field = { name: 'ADDER', rawName: 'ADDER', fullPath: 'CONFIGURATION.PRG_MAIN.ADDER',
    iecType: 'REAL', cType: 'float', size: 4, align: 4, read: 'getFloat32', write: 'setFloat32',
    isBool: false, isTime: false, cField: 'var_out_0', cExpr: 'PRG_MAIN.ADDER', accessKind: 'pou' };
  let offset = 32;
  field.offset = offset; offset += 4;
  field.restoreFlagOffset = offset++; field.restoreFlagField = 'restore_var_out_0';
  field.forceFlagOffset = offset++; field.forceFlagField = 'force_var_out_0';
  const fp = (field.align - offset % field.align) % field.align; offset += fp;
  field.forceValueOffset = offset; field.forceValueField = 'force_value_var_out_0'; offset += 4;
  field.writeFlagOffset = offset++; field.writeFlagField = 'write_var_out_0';
  const wp = (field.align - offset % field.align) % field.align; offset += wp;
  field.writeValueOffset = offset; field.writeValueField = 'write_value_var_out_0'; offset += 4;
  return { inputs: [], outputs: [field], totalSize: Math.ceil(offset / 64) * 64,
    structFields: [], externStructs: new Map(), signature: 'test' };
}

function fakeFns() { return { plc_shm_lock() {}, plc_shm_unlock() {} }; }

test('Force and Online Write use independent per-variable slots', () => {
  const meta = makeMeta();
  const bridge = createMemoryBridge(meta, fakeFns());
  bridge.setForce('ADDER', 12.5, true);
  bridge.writeVariable('CONFIGURATION.PRG_MAIN.ADDER', 7.25);
  const view = new DataView(bridge.sab);
  assert.equal(view.getUint8(meta.outputs[0].forceFlagOffset), 1);
  assert.equal(view.getFloat32(meta.outputs[0].forceValueOffset, true), 12.5);
  assert.equal(view.getUint8(meta.outputs[0].writeFlagOffset), 1);
  assert.equal(view.getFloat32(meta.outputs[0].writeValueOffset, true), 7.25);
  bridge.setForce('ADDER', 0, false);
  assert.equal(view.getUint8(meta.outputs[0].forceFlagOffset), 0);
  assert.equal(view.getUint8(meta.outputs[0].writeFlagOffset), 1);
});

test('generated C applies Force before and after logic and consumes Online Write once', () => {
  const meta = makeMeta();
  const file = path.join(os.tmpdir(), `softplc-force-${process.pid}.c`);
  generateCRuntime(meta, file);
  const c = fs.readFileSync(file, 'utf8');
  fs.unlinkSync(file);
  assert.match(c, /static void apply_force_from_shm/);
  assert.match(c, /static void apply_online_writes_from_shm/);
  assert.match(c, /config_run__\(current_tick\+\+\);[\s\S]*apply_force_from_shm\(\);/);
  assert.match(c, /apply_online_writes_from_shm\(\);[\s\S]*apply_force_from_shm\(\);[\s\S]*config_run__/);
  assert.match(c, /shm->write_var_out_0 = 0/);
});
