'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { bundleStProject, formatCompilerErrors } = require('../bundler');
const { parseVariablesCsv, generateCRuntime } = require('../codegen');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-gvl-'));
const project = path.join(tmp, 'project');
const work = path.join(tmp, 'work');
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(work, { recursive: true });

fs.writeFileSync(path.join(project, 'config.st'), `CONFIGURATION STD_CONF
RESOURCE STD_RESSOURCE ON PLC
    TASK MAIN_TASK(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM MAININST WITH MAIN_TASK : PRG_MAIN;
END_RESOURCE
END_CONFIGURATION
`);
fs.writeFileSync(path.join(project, 'PRG_Main.st'), `PROGRAM PRG_MAIN
    VAR_EXTERNAL
        gStart : BOOL;
        gCounter : INT;
    END_VAR
    VAR
        localCounter : INT;
    END_VAR
    localCounter := localCounter + 1;
    gCounter := gCounter + 1;
END_PROGRAM
`);
fs.writeFileSync(path.join(project, 'GVL_Process.gvl'), `(* Project-wide signals *)
VAR_GLOBAL
    gStart : BOOL := FALSE;
    gCounter : INT := 10;
END_VAR
`);
fs.writeFileSync(path.join(project, 'GVL_Analog.gvl'), `VAR_GLOBAL
    gTemperature : REAL := 0.0;
END_VAR
`);

try {
    const bundlePath = path.join(work, 'bundle.st');
    const bundle = bundleStProject(project, bundlePath);
    const text = fs.readFileSync(bundlePath, 'utf8');
    assert.match(text, /CONFIGURATION STD_CONF\s+VAR_GLOBAL[\s\S]*gStart/i,
        'GVL must be injected into CONFIGURATION before RESOURCE');
    assert.ok(text.indexOf('VAR_GLOBAL') < text.indexOf('RESOURCE STD_RESSOURCE'));
    assert.equal((text.match(/\bVAR_GLOBAL\b/g) || []).length, 1, 'multiple GVL files must form one configuration-level block');
    assert.equal(bundle.gvlFilesCount, 2);
    assert.ok(bundle.variableDeclarations.some(d => d.name === 'GSTART' &&
        d.declarationKind === 'VAR_GLOBAL' && d.configurationName === 'STD_CONF'));
    assert.ok(bundle.variableDeclarations.some(d => d.name === 'GSTART' &&
        d.declarationKind === 'VAR_EXTERNAL' && d.pouName === 'PRG_MAIN'));

    const csvPath = path.join(work, 'VARIABLES.csv');
    fs.writeFileSync(csvPath, [
        '// Programs',
        '0;STD_CONF.STD_RESSOURCE.MAININST;PRG_MAIN;',
        '// Variables',
        '0;FB;STD_CONF.STD_RESSOURCE.MAININST;STD_CONF.STD_RESSOURCE.MAININST;PRG_MAIN;;',
        '1;VAR;STD_CONF.STD_RESSOURCE.MAININST.GSTART;STD_CONF.STD_RESSOURCE.MAININST.GSTART;BOOL;BOOL;',
        '2;VAR;STD_CONF.STD_RESSOURCE.MAININST.GCOUNTER;STD_CONF.STD_RESSOURCE.MAININST.GCOUNTER;INT;INT;',
        '3;VAR;STD_CONF.STD_RESSOURCE.MAININST.LOCALCOUNTER;STD_CONF.STD_RESSOURCE.MAININST.LOCALCOUNTER;INT;INT;',
        ''
    ].join('\n'));

    const meta = parseVariablesCsv(csvPath, new Set(), bundle.variableDeclarations);
    const globals = Object.fromEntries(meta.globalVariables.map(v => [v.rawName, v]));
    assert.deepEqual(Object.keys(globals).sort(), ['GCOUNTER', 'GSTART', 'GTEMPERATURE']);
    assert.equal(meta.outputs.filter(v => v.rawName === 'GSTART').length, 1,
        'VAR_EXTERNAL alias must not duplicate the actual global variable');
    assert.equal(globals.GCOUNTER.fullPath, 'STD_CONF.GCOUNTER');
    assert.equal(globals.GTEMPERATURE.direction, 'global');
    assert.ok(meta.variableRegistry.some(v => v.rawName === 'LOCALCOUNTER' && v.direction === 'internal'));

    const cPath = path.join(work, 'plc_runtime.c');
    generateCRuntime(meta, cPath);
    const c = fs.readFileSync(cPath, 'utf8');
    assert.match(c, /\*__GET_GLOBAL_GSTART\(\)/,
        'native runtime must read global values through MatIEC accessor API');
    assert.match(c, /__IS_GLOBAL_GCOUNTER_FORCED\(\)/,
        'state restore must respect forced global values');

    const gvlEntry = bundle.lineMap.find(entry => entry.relPath === 'GVL_Process.gvl');
    assert.ok(gvlEntry, 'compiler line map must point to the original GVL file');
    const mapped = formatCompilerErrors(`bundle.st:${gvlEntry.startLine}: error`, bundle.lineMap);
    assert.match(mapped, /GVL_Process\.gvl:2: error/);
    const configTail = bundle.lineMap.find(entry => entry.relPath === 'config.st' && entry.origStartLine > 1);
    assert.ok(configTail, 'configuration source map must resume after injected GVL lines');
    const mappedConfig = formatCompilerErrors(`bundle.st:${configTail.startLine}: error`, bundle.lineMap);
    assert.match(mappedConfig, /config\.st:2: error/);

    // Если CONFIGURATION уже содержит VAR_GLOBAL, GVL должен расширить этот
    // блок, а не создавать второй блок, который MatIEC может отвергнуть.
    const mergeProject = path.join(tmp, 'merge-project');
    fs.mkdirSync(mergeProject, { recursive: true });
    fs.writeFileSync(path.join(mergeProject, 'config.st'), `CONFIGURATION C2\nVAR_GLOBAL\n    existingValue : BOOL;\nEND_VAR\nRESOURCE R2 ON PLC\nEND_RESOURCE\nEND_CONFIGURATION\n`);
    fs.writeFileSync(path.join(mergeProject, 'GVL_Extra.gvl'), `VAR_GLOBAL\n    extraValue : INT;\nEND_VAR\n`);
    const merged = bundleStProject(mergeProject, path.join(work, 'merged.st'));
    const mergedText = fs.readFileSync(path.join(work, 'merged.st'), 'utf8');
    assert.equal((mergedText.match(/\bVAR_GLOBAL\b/g) || []).length, 1);
    assert.match(mergedText, /existingValue : BOOL;[\s\S]*extraValue : INT;/);
    assert.ok(merged.variableDeclarations.some(d => d.name === 'EXTRAVALUE' && d.configurationName === 'C2'));

    console.log('PASS GVL injection/merge, VAR_EXTERNAL metadata, global registry and MatIEC accessors');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
