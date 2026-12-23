
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseVariablesCsv, generateCRuntime } = require('../backend/codegen.js');
const csv = [
  '0;CONFIG0.RES0.MAIN;MAIN',
  '1;FB;CONFIG0.RES0.FB1;X;0;FB_TYPE',
  '2;VAR;CONFIG0.RES0.MAIN.SCALAR;X;0;DINT',
  '3;VAR;CONFIG0.RES0.FB1.LOCAL;X;0;REAL',
  '4;VAR;CONFIG0.RES0.MAIN.NUMS[1];X;0;DINT',
  '5;VAR;CONFIG0.RES0.MAIN.ONE.OK;X;0;BOOL',
  '6;VAR;CONFIG0.RES0.MAIN.MANY[0].OK;X;0;BOOL'
].join('\n');
const csvPath = path.join(os.tmpdir(), 'softplc-array-test.csv');
fs.writeFileSync(csvPath, csv);
const declarations = [
 {name:'SCALAR',iecType:'DINT',scopeKind:'pou',pouName:'MAIN',pouKind:'PROGRAM',declarationKind:'VAR',direction:'internal'},
 {name:'NUMS',iecType:'ARRAY [1..3] OF DINT',scopeKind:'pou',pouName:'MAIN',pouKind:'PROGRAM',declarationKind:'VAR',direction:'internal'},
 {name:'MATRIX',iecType:'ARRAY [1..2, -1..0] OF REAL',scopeKind:'pou',pouName:'MAIN',pouKind:'PROGRAM',declarationKind:'VAR',direction:'internal'},
 {name:'ONE',iecType:'T_REC',scopeKind:'pou',pouName:'MAIN',pouKind:'PROGRAM',declarationKind:'VAR',direction:'internal'},
 {name:'MANY',iecType:'ARRAY [0..1] OF T_REC',scopeKind:'pou',pouName:'MAIN',pouKind:'PROGRAM',declarationKind:'VAR',direction:'internal'},
 {name:'ONEFB',iecType:'T_REC',scopeKind:'pou',pouName:'FB_TYPE',pouKind:'FUNCTION_BLOCK',declarationKind:'VAR',direction:'internal'}
];
const types = {
 T_INNER: [
  {name:'VALUE',type:'REAL'},
  {name:'ARR',type:'ARRAY [0..1] OF INT'}
 ],
 T_REC: [
  {name:'OK',type:'BOOL'},
  {name:'VALUES',type:'ARRAY [1..2] OF REAL'},
  {name:'INNER',type:'T_INNER'},
  {name:'INNERS',type:'ARRAY [0..1] OF T_INNER'}
 ]
};
const meta = parseVariablesCsv(csvPath, new Set(), declarations, types);
const names = meta.outputs.map(x=>x.fullPath);
const expected = [
 'CONFIG0.RES0.MAIN.NUMS[1]','CONFIG0.RES0.MAIN.MATRIX[1][-1]','CONFIG0.RES0.MAIN.MATRIX[2][0]','CONFIG0.RES0.MAIN.NUMS[2]','CONFIG0.RES0.MAIN.NUMS[3]',
 'CONFIG0.RES0.MAIN.ONE.OK','CONFIG0.RES0.MAIN.ONE.VALUES[1]',
 'CONFIG0.RES0.MAIN.ONE.INNER.VALUE','CONFIG0.RES0.MAIN.ONE.INNER.ARR[0]',
 'CONFIG0.RES0.MAIN.ONE.INNERS[0].VALUE','CONFIG0.RES0.MAIN.ONE.INNERS[1].ARR[1]',
 'CONFIG0.RES0.MAIN.MANY[1].INNERS[1].ARR[1]',
 'CONFIG0.RES0.FB1.ONEFB.INNER.ARR[1]'
];
for (const e of expected) if (!names.includes(e)) throw new Error('Missing '+e);
const generated = meta.outputs.filter(x=>x.accessKind==='composite');
for (const p of ['CONFIG0.RES0.MAIN.NUMS[1]','CONFIG0.RES0.MAIN.ONE.OK','CONFIG0.RES0.MAIN.MANY[0].OK']) {
 const hits = meta.outputs.filter(x=>x.fullPath===p);
 if (hits.length!==1 || hits[0].accessKind!=='composite') throw new Error('Flat CSV entry was not replaced: '+p);
}
if (generated.some(x=>!x.cMember || !x.cMember.includes('.table[') && x.iecType==='REAL' && x.fullPath.includes('NUMS'))) {}
const bad = generated.filter(x=>x.cMember.includes('undefined'));
if (bad.length) throw new Error('Bad C member path');
const cPath = path.join(os.tmpdir(),'softplc-array-runtime.c');
generateCRuntime(meta,cPath);
const c = fs.readFileSync(cPath,'utf8');
if (!c.includes('__GET_VAR(RES0__MAIN.NUMS,.table[(1) - (1)])')) throw new Error('Missing scalar array accessor');
if (!c.includes('__GET_VAR(RES0__MAIN.MANY,.table[(0) - (0)].INNERS.table[(1) - (0)].ARR.table[(1) - (0)])')) throw new Error('Missing nested array-of-struct accessor');
console.log(JSON.stringify({outputs:meta.outputs.length,composite:generated.length,examples:expected.length}));
