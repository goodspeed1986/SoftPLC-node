PROGRAM PRG_Conveyor
    VAR_INPUT
        IN_StartBtn : BOOL;
        IN_StopBtn  : BOOL;
        IN_Fault    : BOOL;
        IN_ModbusHolding0 : INT := 0;
    END_VAR
    VAR_OUTPUT
        OUT_Motor   : BOOL;
        OUT_Alarm   : BOOL;
    END_VAR
    VAR
        Running     : BOOL := FALSE;
CNT: INT:=0;
CNT1: REAL;
TEST1: REAL;
Timer1 : TON;

    END_VAR

CNT:=CNT+1;
CNT1:=CNT1+1.0;
TEST1:= TEST1 + 0.2;
    IF IN_Fault OR IN_StopBtn THEN
        Running := FALSE;
    ELSIF IN_StartBtn THEN
        Running := TRUE;
    END_IF;
    OUT_Motor := Running AND NOT IN_Fault;
    OUT_Alarm := IN_Fault;
END_PROGRAM

CONFIGURATION STD_CONF
    RESOURCE STD_RESSOURCE ON PLC
        TASK MainTask(INTERVAL := T#10ms, PRIORITY := 1);
        PROGRAM MainInst WITH MainTask : PRG_Conveyor;
    END_RESOURCE
END_CONFIGURATION
