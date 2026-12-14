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
