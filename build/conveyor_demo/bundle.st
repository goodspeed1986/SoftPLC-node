FUNCTION tets_dsd : REAL
    VAR_INPUT
        InVal : REAL;
    END_VAR
    VAR
        TempVal : REAL;
    END_VAR
    TempVal := InVal;
    tets_dsd := TempVal;
END_FUNCTION
FUNCTION_BLOCK ggg

VAR_INPUT
        Enable : BOOL;
    END_VAR
    VAR_OUTPUT
        Active : BOOL;
    END_VAR
    VAR
        EdgeTrig : R_TRIG;
        PulseGen : TON;
    END_VAR

EdgeTrig(CLK := Enable);
    PulseGen(IN := Enable, PT := T#1s);
    Active := Enable;

END_FUNCTION_BLOCK
PROGRAM Main

VAR_INPUT
        IN_Start : BOOL;
    END_VAR
    VAR_OUTPUT
        OUT_Run  : BOOL;
    END_VAR
    VAR
        CycleCnt : DINT := 0;
    END_VAR

CycleCnt := CycleCnt + 1;
    OUT_Run := IN_Start;

END_PROGRAM
PROGRAM PRG_Conveyor

VAR_INPUT
        StartBtn : BOOL;
        StopBtn  : BOOL;
        Fault    : BOOL;
        ModbusHolding0 : INT := 0;
    END_VAR
    VAR_OUTPUT
        Motor   : BOOL;
        Alarm   : BOOL;
    END_VAR
    VAR
        Running     : BOOL := FALSE;
        CNT: INT:=0;
        CNT1: REAL;
        TEST1: REAL;

        Timer1 : TON;
        ADDER: REAL:= 2.0;
        ADDER2: REAL:=3.0;
        test_fb1 : ggg;
        
    Inst_R_TRIG : R_TRIG;
    Inst_TOF : TOF;
    END_VAR
VAR_EXTERNAL
   gStart1 : BOOL;
  
END_VAR

CNT:=CNT+REAL_TO_INT(ADDER2);
Inst_TOF(IN := FALSE, PT := T#1s);
CNT1:=CNT1+ADDER2;
TEST1:= TEST1 + 0.2;
test_fb1();
Timer1(IN:=StartBtn, PT:= T#2s);
    IF Fault OR StopBtn THEN
        Running := FALSE;
    ELSIF StartBtn THEN
        Running := TRUE;
    END_IF;
    Motor := Running AND NOT Fault;
    Alarm := Fault;
Inst_R_TRIG(CLK := FALSE);

END_PROGRAM
CONFIGURATION STD_CONF
VAR_GLOBAL

                                             
                                        

              
    gStart1 : BOOL := FALSE;
END_VAR
    RESOURCE STD_RESSOURCE ON PLC
        TASK MainTask(INTERVAL := T#10ms, PRIORITY := 1);
        PROGRAM MainInst WITH MainTask : PRG_Conveyor;
        PROGRAM Inst_MainTask_Main WITH MainTask : Main;
    END_RESOURCE
END_CONFIGURATION