// FUNCTION
REAL TETS_DSD(
  BOOL EN, 
  BOOL *__ENO, 
  REAL INVAL)
{
  BOOL ENO = __BOOL_LITERAL(TRUE);
  REAL TEMPVAL = 0;
  REAL TETS_DSD = 0;

  // Control execution
  if (!EN) {
    if (__ENO != NULL) {
      *__ENO = __BOOL_LITERAL(FALSE);
    }
    return TETS_DSD;
  }
  TEMPVAL = INVAL;
  TETS_DSD = TEMPVAL;

  goto __end;

__end:
  if (__ENO != NULL) {
    *__ENO = ENO;
  }
  return TETS_DSD;
}


void GGG_init__(GGG *data__, BOOL retain) {
  __INIT_VAR(data__->EN,__BOOL_LITERAL(TRUE),retain)
  __INIT_VAR(data__->ENO,__BOOL_LITERAL(TRUE),retain)
  __INIT_VAR(data__->ENABLE,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->ACTIVE,__BOOL_LITERAL(FALSE),retain)
  R_TRIG_init__(&data__->EDGETRIG,retain);
  TON_init__(&data__->PULSEGEN,retain);
}

// Code part
void GGG_body__(GGG *data__) {
  // Control execution
  if (!__GET_VAR(data__->EN)) {
    __SET_VAR(data__->,ENO,,__BOOL_LITERAL(FALSE));
    return;
  }
  else {
    __SET_VAR(data__->,ENO,,__BOOL_LITERAL(TRUE));
  }
  // Initialise TEMP variables

  __SET_VAR(data__->EDGETRIG.,CLK,,__GET_VAR(data__->ENABLE,));
  R_TRIG_body__(&data__->EDGETRIG);
  __SET_VAR(data__->PULSEGEN.,IN,,__GET_VAR(data__->ENABLE,));
  __SET_VAR(data__->PULSEGEN.,PT,,__time_to_timespec(1, 0, 1, 0, 0, 0));
  TON_body__(&data__->PULSEGEN);
  __SET_VAR(data__->,ACTIVE,,__GET_VAR(data__->ENABLE,));

  goto __end;

__end:
  return;
} // GGG_body__() 





void MAIN_init__(MAIN *data__, BOOL retain) {
  __INIT_VAR(data__->IN_START,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->OUT_RUN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->CYCLECNT,0,retain)
}

// Code part
void MAIN_body__(MAIN *data__) {
  // Initialise TEMP variables

  __SET_VAR(data__->,CYCLECNT,,(__GET_VAR(data__->CYCLECNT,) + 1));
  __SET_VAR(data__->,OUT_RUN,,__GET_VAR(data__->IN_START,));

  goto __end;

__end:
  return;
} // MAIN_body__() 





void PRG_CONVEYOR_init__(PRG_CONVEYOR *data__, BOOL retain) {
  __INIT_VAR(data__->STARTBTN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->STOPBTN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->FAULT,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->MODBUSHOLDING0,0,retain)
  __INIT_VAR(data__->MOTOR,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->ALARM,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->RUNNING,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->CNT,0,retain)
  __INIT_VAR(data__->CNT1,0,retain)
  __INIT_VAR(data__->TEST1,0,retain)
  TON_init__(&data__->TIMER1,retain);
  __INIT_VAR(data__->ADDER,2.0,retain)
  __INIT_VAR(data__->ADDER2,3.0,retain)
  GGG_init__(&data__->TEST_FB1,retain);
  R_TRIG_init__(&data__->INST_R_TRIG,retain);
  TOF_init__(&data__->INST_TOF,retain);
  __INIT_EXTERNAL(BOOL,GSTART1,data__->GSTART1,retain)
}

// Code part
void PRG_CONVEYOR_body__(PRG_CONVEYOR *data__) {
  // Initialise TEMP variables

  __SET_VAR(data__->,CNT,,(__GET_VAR(data__->CNT,) + REAL_TO_INT(
    (BOOL)__BOOL_LITERAL(TRUE),
    NULL,
    (REAL)__GET_VAR(data__->ADDER2,))));
  __SET_VAR(data__->INST_TOF.,IN,,__BOOL_LITERAL(FALSE));
  __SET_VAR(data__->INST_TOF.,PT,,__time_to_timespec(1, 0, 1, 0, 0, 0));
  TOF_body__(&data__->INST_TOF);
  __SET_VAR(data__->,CNT1,,(__GET_VAR(data__->CNT1,) + __GET_VAR(data__->ADDER2,)));
  __SET_VAR(data__->,TEST1,,(__GET_VAR(data__->TEST1,) + 0.2));
  GGG_body__(&data__->TEST_FB1);
  __SET_VAR(data__->TIMER1.,IN,,__GET_VAR(data__->STARTBTN,));
  __SET_VAR(data__->TIMER1.,PT,,__time_to_timespec(1, 0, 2, 0, 0, 0));
  TON_body__(&data__->TIMER1);
  if ((__GET_VAR(data__->FAULT,) || __GET_VAR(data__->STOPBTN,))) {
    __SET_VAR(data__->,RUNNING,,__BOOL_LITERAL(FALSE));
  } else if (__GET_VAR(data__->STARTBTN,)) {
    __SET_VAR(data__->,RUNNING,,__BOOL_LITERAL(TRUE));
  };
  __SET_VAR(data__->,MOTOR,,(__GET_VAR(data__->RUNNING,) && !(__GET_VAR(data__->FAULT,))));
  __SET_VAR(data__->,ALARM,,__GET_VAR(data__->FAULT,));
  __SET_VAR(data__->INST_R_TRIG.,CLK,,__BOOL_LITERAL(FALSE));
  R_TRIG_body__(&data__->INST_R_TRIG);

  goto __end;

__end:
  return;
} // PRG_CONVEYOR_body__() 





