void PRG_CONVEYOR_init__(PRG_CONVEYOR *data__, BOOL retain) {
  __INIT_VAR(data__->IN_STARTBTN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->IN_STOPBTN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->IN_FAULT,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->IN_MODBUSHOLDING0,0,retain)
  __INIT_VAR(data__->OUT_MOTOR,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->OUT_ALARM,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->RUNNING,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->CNT,0,retain)
  __INIT_VAR(data__->CNT1,0,retain)
  __INIT_VAR(data__->TEST1,0,retain)
  TON_init__(&data__->TIMER1,retain);
}

// Code part
void PRG_CONVEYOR_body__(PRG_CONVEYOR *data__) {
  // Initialise TEMP variables

  __SET_VAR(data__->,CNT,,(__GET_VAR(data__->CNT,) + 1));
  __SET_VAR(data__->,CNT1,,(__GET_VAR(data__->CNT1,) + 1.0));
  __SET_VAR(data__->,TEST1,,(__GET_VAR(data__->TEST1,) + 0.2));
  if ((__GET_VAR(data__->IN_FAULT,) || __GET_VAR(data__->IN_STOPBTN,))) {
    __SET_VAR(data__->,RUNNING,,__BOOL_LITERAL(FALSE));
  } else if (__GET_VAR(data__->IN_STARTBTN,)) {
    __SET_VAR(data__->,RUNNING,,__BOOL_LITERAL(TRUE));
  };
  __SET_VAR(data__->,OUT_MOTOR,,(__GET_VAR(data__->RUNNING,) && !(__GET_VAR(data__->IN_FAULT,))));
  __SET_VAR(data__->,OUT_ALARM,,__GET_VAR(data__->IN_FAULT,));

  goto __end;

__end:
  return;
} // PRG_CONVEYOR_body__() 





