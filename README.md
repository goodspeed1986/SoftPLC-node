# SoftPLC Codegen: MatIEC array storage filtering

This package contains a replacement for `backend/codegen.js` and a focused regression test.

## Fix

MatIEC may expose an IEC array's internal storage in `VARIABLES.csv` as paths such as
`BOOLARR.value.table[0]`. These are implementation details, not IEC variables. The
Codegen now resolves the declaration path through the owning POU and any user-defined
STRUCT fields, then skips a row only when it reaches a declared ARRAY's `value.table[index]`
storage. The normal composite expansion creates the public IEC paths such as `BOOLARR[1]`.

This is deliberately schema-aware: legitimate STRUCT fields such as `VALUE` are not
filtered just because their name is `VALUE`.

## Install

Replace the project's `backend/codegen.js` with the file in `backend/codegen.js`.

## Test

From this package directory run:

```bash
node test/array-storage.test.js
```

The test covers primitive arrays, arrays of STRUCT, arrays nested inside STRUCT, and
legitimate STRUCT scalar members. It validates generated descriptor C text, but does
not replace a real MatIEC/TinyCC build against the project's exact generated headers.
