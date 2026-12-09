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
  __INIT_EXTERNAL(BOOL,GSTART1,data__->GSTART1,retain)
}

// Code part
void PRG_CONVEYOR_body__(PRG_CONVEYOR *data__) {
  // Initialise TEMP variables

  __SET_VAR(data__->,CNT,,(__GET_VAR(data__->CNT,) + REAL_TO_INT(
    (BOOL)__BOOL_LITERAL(TRUE),
    NULL,
    (REAL)__GET_VAR(data__->ADDER2,))));
  __SET_VAR(data__->,CNT1,,(__GET_VAR(data__->CNT1,) + __GET_VAR(data__->ADDER2,)));
  __SET_VAR(data__->,TEST1,,(__GET_VAR(data__->TEST1,) + 0.2));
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

  goto __end;

__end:
  return;
} // PRG_CONVEYOR_body__() 





