#ifndef __POUS_H
#define __POUS_H

#include "accessor.h"
#include "iec_std_lib.h"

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
  __DECLARE_EXTERNAL(BOOL,GSTART1)

} PRG_CONVEYOR;

void PRG_CONVEYOR_init__(PRG_CONVEYOR *data__, BOOL retain);
// Code part
void PRG_CONVEYOR_body__(PRG_CONVEYOR *data__);
#endif //__POUS_H
