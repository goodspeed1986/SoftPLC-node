#ifndef __POUS_H
#define __POUS_H

#include "accessor.h"
#include "iec_std_lib.h"

// FUNCTION
REAL TETS_DSD(
  BOOL EN, 
  BOOL *__ENO, 
  REAL INVAL);
// FUNCTION_BLOCK GGG
// Data part
typedef struct {
  // FB Interface - IN, OUT, IN_OUT variables
  __DECLARE_VAR(BOOL,EN)
  __DECLARE_VAR(BOOL,ENO)
  __DECLARE_VAR(BOOL,ENABLE)
  __DECLARE_VAR(BOOL,ACTIVE)

  // FB private variables - TEMP, private and located variables
  R_TRIG EDGETRIG;
  TON PULSEGEN;

} GGG;

void GGG_init__(GGG *data__, BOOL retain);
// Code part
void GGG_body__(GGG *data__);
// PROGRAM MAIN
// Data part
typedef struct {
  // PROGRAM Interface - IN, OUT, IN_OUT variables
  __DECLARE_VAR(BOOL,IN_START)
  __DECLARE_VAR(BOOL,OUT_RUN)

  // PROGRAM private variables - TEMP, private and located variables
  __DECLARE_VAR(DINT,CYCLECNT)

} MAIN;

void MAIN_init__(MAIN *data__, BOOL retain);
// Code part
void MAIN_body__(MAIN *data__);
// PROGRAM PRG_CONVEYOR
// Data part
typedef struct {
  // PROGRAM Interface - IN, OUT, IN_OUT variables
  __DECLARE_VAR(BOOL,STARTBTN)
  __DECLARE_VAR(BOOL,STOPBTN)
  __DECLARE_VAR(BOOL,FAULT)
  __DECLARE_VAR(INT,MODBUSHOLDING0)
  __DECLARE_VAR(BOOL,MOTOR)
  __DECLARE_VAR(BOOL,ALARM)

  // PROGRAM private variables - TEMP, private and located variables
  __DECLARE_VAR(BOOL,RUNNING)
  __DECLARE_VAR(INT,CNT)
  __DECLARE_VAR(REAL,CNT1)
  __DECLARE_VAR(REAL,TEST1)
  TON TIMER1;
  __DECLARE_VAR(REAL,ADDER)
  __DECLARE_VAR(REAL,ADDER2)
  GGG TEST_FB1;
  R_TRIG INST_R_TRIG;
  TOF INST_TOF;
  __DECLARE_EXTERNAL(BOOL,GSTART1)

} PRG_CONVEYOR;

void PRG_CONVEYOR_init__(PRG_CONVEYOR *data__, BOOL retain);
// Code part
void PRG_CONVEYOR_body__(PRG_CONVEYOR *data__);
#endif //__POUS_H
