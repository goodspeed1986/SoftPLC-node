PROGRAM PRG_MainLogic
VAR_INPUT
    IN_StartBtn : BOOL;
    IN_StopBtn  : BOOL;
    IN_Fault    : BOOL;
    IN_Level    : REAL := 0.0;
END_VAR
VAR_OUTPUT
    OUT_Pump    : BOOL;
    OUT_Valve   : BOOL;
    OUT_Heater  : BOOL;
END_VAR
VAR
    Running     : BOOL;
END_VAR

IF IN_Fault OR IN_StopBtn THEN
    Running := FALSE;
ELSIF IN_StartBtn THEN
    Running := TRUE;
END_IF;

OUT_Pump := Running AND NOT IN_Fault;
OUT_Valve := Running;
OUT_Heater := Running AND (IN_Level > 20.0);
END_PROGRAM
