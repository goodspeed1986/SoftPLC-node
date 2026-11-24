// FUNCTION
REAL F_CLAMPPERCENT(
  BOOL EN, 
  BOOL *__ENO, 
  REAL VAL)
{
  BOOL ENO = __BOOL_LITERAL(TRUE);
  REAL F_CLAMPPERCENT = 0;

  // Control execution
  if (!EN) {
    if (__ENO != NULL) {
      *__ENO = __BOOL_LITERAL(FALSE);
    }
    return F_CLAMPPERCENT;
  }
  if ((VAL < 0.0)) {
    F_CLAMPPERCENT = 0.0;
  } else if ((VAL > 100.0)) {
    F_CLAMPPERCENT = 100.0;
  } else {
    F_CLAMPPERCENT = VAL;
  };

  goto __end;

__end:
  if (__ENO != NULL) {
    *__ENO = ENO;
  }
  return F_CLAMPPERCENT;
}


void FB_HYSTERESISPUMP_init__(FB_HYSTERESISPUMP *data__, BOOL retain) {
  __INIT_VAR(data__->EN,__BOOL_LITERAL(TRUE),retain)
  __INIT_VAR(data__->ENO,__BOOL_LITERAL(TRUE),retain)
  __INIT_VAR(data__->ENABLE,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->LEVEL,0,retain)
  __INIT_VAR(data__->LOWLIM,0,retain)
  __INIT_VAR(data__->HIGHLIM,0,retain)
  __INIT_VAR(data__->PUMPCMD,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->LATCHED,__BOOL_LITERAL(FALSE),retain)
}

// Code part
void FB_HYSTERESISPUMP_body__(FB_HYSTERESISPUMP *data__) {
  // Control execution
  if (!__GET_VAR(data__->EN)) {
    __SET_VAR(data__->,ENO,,__BOOL_LITERAL(FALSE));
    return;
  }
  else {
    __SET_VAR(data__->,ENO,,__BOOL_LITERAL(TRUE));
  }
  // Initialise TEMP variables

  if (!(__GET_VAR(data__->ENABLE,))) {
    __SET_VAR(data__->,LATCHED,,__BOOL_LITERAL(FALSE));
  } else if ((__GET_VAR(data__->LEVEL,) < __GET_VAR(data__->LOWLIM,))) {
    __SET_VAR(data__->,LATCHED,,__BOOL_LITERAL(TRUE));
  } else if ((__GET_VAR(data__->LEVEL,) >= __GET_VAR(data__->HIGHLIM,))) {
    __SET_VAR(data__->,LATCHED,,__BOOL_LITERAL(FALSE));
  };
  __SET_VAR(data__->,PUMPCMD,,(__GET_VAR(data__->ENABLE,) && __GET_VAR(data__->LATCHED,)));

  goto __end;

__end:
  return;
} // FB_HYSTERESISPUMP_body__() 





void PRG_MAINLOGIC_init__(PRG_MAINLOGIC *data__, BOOL retain) {
  __INIT_VAR(data__->IN_STARTBTN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->IN_STOPBTN,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->IN_FAULT,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->IN_LEVEL,0,retain)
  __INIT_VAR(data__->OUT_PUMP,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->OUT_VALVE,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->OUT_HEATER,__BOOL_LITERAL(FALSE),retain)
  __INIT_VAR(data__->TOTALRUNSECONDS,0,1)
  __INIT_VAR(data__->CYCLECOUNTER,0,1)
  __INIT_VAR(data__->LOWSETPOINT,25.0,1)
  __INIT_VAR(data__->HIGHSETPOINT,85.0,1)
  __INIT_VAR(data__->AUTOMODE,__BOOL_LITERAL(TRUE),retain)
  __INIT_VAR(data__->CLAMPEDLVL,0.0,retain)
  FB_HYSTERESISPUMP_init__(&data__->HYSTFB,retain);
  TON_init__(&data__->SECTIMER,retain);
  __INIT_VAR(data__->PREVPUMP,__BOOL_LITERAL(FALSE),retain)
}

// Code part
void PRG_MAINLOGIC_body__(PRG_MAINLOGIC *data__) {
  // Initialise TEMP variables

  if ((__GET_VAR(data__->IN_FAULT,) || __GET_VAR(data__->IN_STOPBTN,))) {
    __SET_VAR(data__->,AUTOMODE,,__BOOL_LITERAL(FALSE));
  } else if (__GET_VAR(data__->IN_STARTBTN,)) {
    __SET_VAR(data__->,AUTOMODE,,__BOOL_LITERAL(TRUE));
  };
  __SET_VAR(data__->,CLAMPEDLVL,,F_CLAMPPERCENT(
    (BOOL)__BOOL_LITERAL(TRUE),
    NULL,
    (REAL)__GET_VAR(data__->IN_LEVEL,)));
  __SET_VAR(data__->HYSTFB.,ENABLE,,(__GET_VAR(data__->AUTOMODE,) && !(__GET_VAR(data__->IN_FAULT,))));
  __SET_VAR(data__->HYSTFB.,LEVEL,,__GET_VAR(data__->CLAMPEDLVL,));
  __SET_VAR(data__->HYSTFB.,LOWLIM,,__GET_VAR(data__->LOWSETPOINT,));
  __SET_VAR(data__->HYSTFB.,HIGHLIM,,__GET_VAR(data__->HIGHSETPOINT,));
  FB_HYSTERESISPUMP_body__(&data__->HYSTFB);
  __SET_VAR(data__->,OUT_PUMP,,__GET_VAR(data__->HYSTFB.PUMPCMD,));
  __SET_VAR(data__->,OUT_VALVE,,(__GET_VAR(data__->CLAMPEDLVL,) > 90.0));
  __SET_VAR(data__->,OUT_HEATER,,(__GET_VAR(data__->AUTOMODE,) && (__GET_VAR(data__->CLAMPEDLVL,) > 20.0)));
  if ((__GET_VAR(data__->OUT_PUMP,) && !(__GET_VAR(data__->PREVPUMP,)))) {
    __SET_VAR(data__->,CYCLECOUNTER,,(__GET_VAR(data__->CYCLECOUNTER,) + 1));
  };
  __SET_VAR(data__->,PREVPUMP,,__GET_VAR(data__->OUT_PUMP,));
  __SET_VAR(data__->SECTIMER.,IN,,__GET_VAR(data__->OUT_PUMP,));
  __SET_VAR(data__->SECTIMER.,PT,,__time_to_timespec(1, 0, 1, 0, 0, 0));
  TON_body__(&data__->SECTIMER);
  if (__GET_VAR(data__->SECTIMER.Q,)) {
    __SET_VAR(data__->,TOTALRUNSECONDS,,(__GET_VAR(data__->TOTALRUNSECONDS,) + 1));
    __SET_VAR(data__->SECTIMER.,IN,,__BOOL_LITERAL(FALSE));
    TON_body__(&data__->SECTIMER);
  };

  goto __end;

__end:
  return;
} // PRG_MAINLOGIC_body__() 





