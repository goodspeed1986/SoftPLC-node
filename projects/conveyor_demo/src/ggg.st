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
