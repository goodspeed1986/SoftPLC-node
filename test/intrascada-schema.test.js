'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('evaluates IntraSCADA v5 nested group hide expressions', async () => {
  const { evaluate, schemaScope } = await import('../public/js/plugins/intrascada-configurator.js');
  const schema = {
    grid: [{ id: 'pnode' }, { id: 'p2' }, { id: 'p3', hide: '!data.p2.bit' }],
    pnode: [{ prop: 'foldertype', type: 'text' }],
    p2: [{ prop: 'vartype', type: 'droplist' }, { prop: 'bit', type: 'cb' }]
  };
  const scope = schemaScope(schema, { foldertype: 'node', vartype: 'int16', bit: true });
  assert.equal(evaluate("data.pnode.foldertype != 'node'", scope), false);
  assert.equal(evaluate("data.p2.vartype.id != 'bool' && data.p2.bit", scope), true);
  assert.equal(evaluate("!data.p2.bit", scope), false);
});

test('resolves dynamic IntraSCADA option references and option-level hide', async () => {
  const { evaluate, schemaScope, resolveSchemaOptions } = await import('../public/js/plugins/intrascada-configurator.js');
  const schema = { grid: [{ id: 'p1' }], p1: [{ prop: 'transport', type: 'droplist' }] };
  const scope = schemaScope(schema, { transport: 'rtu' }, {
    toolData: { comports: [{ id: '/dev/ttyUSB0', title: '/dev/ttyUSB0' }], loglevelList: [{ id: 0, title: 'Низкий' }, { id: 1, title: 'Средний' }, { id: 2, title: 'Высокий' }] }
  });
  const ports = resolveSchemaOptions({ data: '__tool.comports' }, scope);
  assert.equal(ports.length, 1);
  assert.equal(ports[0].id, '/dev/ttyUSB0');
  const levels = resolveSchemaOptions({ data: 'loglevelList' }, scope);
  assert.deepEqual(levels.map(x => x.id), [0, 1, 2]);
  assert.equal(evaluate("data.p1.transport.id == 'rtu'", scope), true);
});
