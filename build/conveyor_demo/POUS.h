#ifndef __POUS_H
#define __POUS_H

#include "accessor.h"
#include "iec_std_lib.h"

// PROGRAM PRG_CONVEYOR
// Data part
typedef struct {
  // PROGRAM Interface - IN, OUT, IN_OUT variables
  __DECLARE_VAR(BOOL,IN_STARTBTN)
  __DECLARE_VAR(BOOL,IN_STOPBTN)
  __DECLARE_VAR(BOOL,IN_FAULT)
  __DECLARE_VAR(INT,IN_MODBUSHOLDING0)
  __DECLARE_VAR(BOOL,OUT_MOTOR)
  __DECLARE_VAR(BOOL,OUT_ALARM)

  // PROGRAM private variables - TEMP, private and located variables
  __DECLARE_VAR(BOOL,RUNNING)
  __DECLARE_VAR(INT,CNT)
  __DECLARE_VAR(REAL,CNT1)
  __DECLARE_VAR(REAL,TEST1)
  TON TIMER1;

} PRG_CONVEYOR;

void PRG_CONVEYOR_init__(PRG_CONVEYOR *data__, BOOL retain);
// Code part
void PRG_CONVEYOR_body__(PRG_CONVEYOR *data__);
#endif //__POUS_H
