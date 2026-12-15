'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { variableMatchesSubscription } = require('../backend/telemetry-filter');

test('matches a POU local through compiler ownerType metadata', () => {
    assert.equal(variableMatchesSubscription(
        { name: 'STATE', fullPath: 'CONFIGURATION.RESOURCE.MAININST.STATE', ownerType: 'PRG_MAIN', iecType: 'BOOL' },
        { pouName: 'PRG_MAIN', variableNames: ['STATE'], instancePaths: [] }
    ), true);
});

test('does not leak same-named local from another POU', () => {
    assert.equal(variableMatchesSubscription(
        { name: 'STATE', fullPath: 'CONFIGURATION.RESOURCE.OTHERINST.STATE', ownerType: 'PRG_OTHER' },
        { pouName: 'PRG_MAIN', variableNames: ['STATE'], instancePaths: [] }
    ), false);
});

test('matches flattened timer internals by declared FB instance name', () => {
    assert.equal(variableMatchesSubscription(
        { name: 'TIMER1_ET', fullPath: 'CONFIGURATION.RESOURCE.MAININST.TIMER1.ET', ownerType: 'TON' },
        { pouName: 'PRG_MAIN', variableNames: ['TIMER1'], instancePaths: ['TIMER1'], programInstances: ['MAININST'] }
    ), true);
});

test('matches nested FB fields only within the subscribed POU path', () => {
    assert.equal(variableMatchesSubscription(
        { name: 'MOTOR_FB_SPEED', fullPath: 'CONFIGURATION.RESOURCE.MAININST.MOTOR_FB.SPEED', ownerType: 'FB_MOTOR' },
        { pouName: 'PRG_MAIN', variableNames: ['MOTOR_FB'], instancePaths: ['MOTOR_FB'], programInstances: ['MAININST'] }
    ), true);
    assert.equal(variableMatchesSubscription(
        { name: 'MOTOR_FB_SPEED', fullPath: 'CONFIGURATION.RESOURCE.OTHERINST.MOTOR_FB.SPEED', ownerType: 'FB_MOTOR' },
        { pouName: 'PRG_MAIN', variableNames: ['MOTOR_FB'], instancePaths: ['MOTOR_FB'], programInstances: ['MAININST'] }
    ), false);
});
