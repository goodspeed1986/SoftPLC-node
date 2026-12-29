const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseVariablesCsv, generateCRuntime } = require('../backend/codegen');
const { extractStructuredTypes } = require('../backend/bundler');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-composite-c-'));
try {
  const st = `TYPE T_INNER : STRUCT Enabled : BOOL; Value : REAL; END_STRUCT; END_TYPE
TYPE T_OUTER : STRUCT InnerData : T_INNER; Samples : ARRAY[1..2] OF REAL; Nodes : ARRAY[0..1] OF T_INNER; END_STRUCT; END_TYPE
PROGRAM MAIN VAR Single : T_OUTER; Items : ARRAY[1..2] OF T_OUTER; Grid : ARRAY[0..1,2..3] OF REAL; BoolItems : ARRAY[1..3] OF BOOL; END_VAR END_PROGRAM
CONFIGURATION STD_CONF VAR_GLOBAL GvlStruct : T_OUTER; GvlItems : ARRAY[1..2] OF T_INNER; GvlFlags : ARRAY[0..2] OF BOOL; END_VAR RESOURCE STD_RESSOURCE ON PLC TASK MainTask(INTERVAL:=T#10ms,PRIORITY:=1); PROGRAM MainInst WITH MainTask : MAIN; END_RESOURCE END_CONFIGURATION`;
  const csv = path.join(dir, 'VARIABLES.csv');
  fs.writeFileSync(csv, '0;STD_CONF.STD_RESSOURCE.MAININST;MAIN;\n0;FB;STD_CONF.STD_RESSOURCE.MAININST;STD_CONF.STD_RESSOURCE.MAININST;MAIN;;0;\n');
  const decls = [
    ['SINGLE','T_OUTER'], ['ITEMS','ARRAY[1..2] OF T_OUTER'], ['GRID','ARRAY[0..1,2..3] OF REAL'], ['BOOLITEMS','ARRAY[1..3] OF BOOL']
  ].map(([name,iecType])=>({name,pouName:'MAIN',pouKind:'PROGRAM',declarationKind:'VAR',scopeKind:'pou',direction:'internal',iecType}));
  for (const [name,iecType] of [['GVLSTRUCT','T_OUTER'],['GVLITEMS','ARRAY[1..2] OF T_INNER'],['GVLFLAGS','ARRAY[0..2] OF BOOL']]) decls.push({name,pouName:null,configurationName:'STD_CONF',declarationKind:'VAR_GLOBAL',scopeKind:'global',direction:'global',iecType});
  const meta = parseVariablesCsv(csv,new Set(),decls,extractStructuredTypes(st));
  generateCRuntime(meta,path.join(dir,'plc_runtime.c'));
  fs.writeFileSync(path.join(dir,'iec_std_lib.h'),'#pragma once\n#include <stdint.h>\n');
  fs.writeFileSync(path.join(dir,'POUS.h'), `#pragma once
#include <stdint.h>
typedef uint8_t BOOL; typedef float REAL;
typedef struct { BOOL value; uint8_t flags; } __IEC_BOOL_t;
typedef struct { REAL value; uint8_t flags; } __IEC_REAL_t;
typedef struct { BOOL ENABLED; REAL VALUE; } T_INNER;
typedef struct { __IEC_REAL_t table[2]; } __ARRAY_OF_REAL_2;
typedef struct { __ARRAY_OF_REAL_2 value; uint8_t flags; } __IEC___ARRAY_OF_REAL_2_t;
typedef struct { T_INNER table[2]; } __ARRAY_OF_T_INNER_2;
typedef struct { __ARRAY_OF_T_INNER_2 value; uint8_t flags; } __IEC___ARRAY_OF_T_INNER_2_t;
typedef struct { __IEC_REAL_t table[2][2]; } __ARRAY_OF_REAL_2_2;
typedef struct { __ARRAY_OF_REAL_2_2 value; uint8_t flags; } __IEC___ARRAY_OF_REAL_2_2_t;
typedef struct { __IEC_BOOL_t table[3]; } __ARRAY_OF_BOOL_3;
typedef struct { __ARRAY_OF_BOOL_3 value; uint8_t flags; } __IEC___ARRAY_OF_BOOL_3_t;
typedef struct { T_INNER INNERDATA; __IEC___ARRAY_OF_REAL_2_t SAMPLES; __IEC___ARRAY_OF_T_INNER_2_t NODES; } T_OUTER;
typedef struct { T_OUTER table[2]; } __ARRAY_OF_T_OUTER_2;
typedef struct { __ARRAY_OF_T_OUTER_2 value; uint8_t flags; } __IEC___ARRAY_OF_T_OUTER_2_t;
typedef struct { T_OUTER value; uint8_t flags; } __IEC_T_OUTER_t;
typedef struct { __IEC_T_OUTER_t SINGLE; __IEC___ARRAY_OF_T_OUTER_2_t ITEMS; __IEC___ARRAY_OF_REAL_2_2_t GRID; __IEC___ARRAY_OF_BOOL_3_t BOOLITEMS; } MAIN;
extern MAIN STD_RESSOURCE__MAININST;
T_OUTER *__GET_GLOBAL_GVLSTRUCT(void);
__ARRAY_OF_T_INNER_2 *__GET_GLOBAL_GVLITEMS(void);
__ARRAY_OF_BOOL_3 *__GET_GLOBAL_GVLFLAGS(void);
`);
  fs.writeFileSync(path.join(dir,'STD_CONF.h'),'#pragma once\n#include "POUS.h"\n');
  const r = spawnSync('gcc',['-std=c11','-fsyntax-only','-I',dir,path.join(dir,'plc_variables.c')],{encoding:'utf8'});
  if (r.status !== 0) throw new Error(r.stderr || r.stdout || `gcc exit ${r.status}`);
  process.stdout.write('generated plc_variables.c: gcc syntax check passed\n');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
