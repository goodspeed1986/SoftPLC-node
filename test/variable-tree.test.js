'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let helpers;
test('loads browser variable tree helpers', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../public/js/online/variable-tree.js'), 'utf8');
    helpers = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
});

test('groups nested STRUCT and FB fields by IEC path', () => {
    const variables = [
        { name: 'MOTOR_SPEED', fullPath: 'CONFIGURATION.RESOURCE.MAININST.MOTOR.Speed', iecType: 'REAL', value: 1500 },
        { name: 'MOTOR_ENABLED', fullPath: 'CONFIGURATION.RESOURCE.MAININST.MOTOR.Enabled', iecType: 'BOOL', value: true },
        { name: 'MOTOR_DRIVE_READY', fullPath: 'CONFIGURATION.RESOURCE.MAININST.MOTOR.Drive.Ready', iecType: 'BOOL', value: true },
        { name: 'TIMER_ET', fullPath: 'CONFIGURATION.RESOURCE.MAININST.TIMER.ET', iecType: 'TIME', value: 'T#1s' },
        { name: 'TIMER_Q', fullPath: 'CONFIGURATION.RESOURCE.MAININST.TIMER.Q', iecType: 'BOOL', value: false }
    ];
    const motor = helpers.collectRuntimeDescendants(variables, 'PRG_MAIN', 'Motor');
    assert.equal(motor.length, 3);
    const tree = helpers.buildRuntimeVariableTree(motor);
    assert.ok(tree.children.has('Speed'));
    assert.ok(tree.children.has('Drive'));
    assert.ok(tree.children.get('Drive').children.has('Ready'));
    assert.equal(helpers.collectRuntimeDescendants(variables, 'PRG_MAIN', 'Timer').length, 2);
});

test('groups flattened compiler member names when full paths are unavailable', () => {
    const variables = [
        { name: 'MOTOR_SPEED', iecType: 'REAL', value: 12.5 },
        { name: 'MOTOR_DRIVE_READY', iecType: 'BOOL', value: true },
        { name: 'PUMP_SPEED', iecType: 'REAL', value: 1 }
    ];
    const entries = helpers.collectRuntimeDescendants(variables, 'PRG_MAIN', 'Motor');
    assert.deepEqual(entries.map(x => x.relativePath), ['DRIVE_READY', 'SPEED']);
});
