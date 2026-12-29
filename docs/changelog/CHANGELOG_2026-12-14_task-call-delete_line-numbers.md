# SoftPLC changes — 2026-12-14

## Task PROGRAM call removal
- Removing a PROGRAM call from the selected TASK now persists immediately to `/api/tasks` and rebuilds the RESOURCE declarations in `config.st`.
- The update removes only the selected task binding; other PROGRAM calls and TASK declarations are retained.
- If the server rejects the update, the previous binding list is restored in the UI and an error is shown.
- Removing a call does not delete the PROGRAM source file from the project; it only removes its scheduled invocation from the TASK.

## ST editor line numbers
- Added a line-number gutter to the executable ST code editor.
- Line numbers refresh as the user types, when another POU is opened, and scroll in sync with the code and syntax-highlight layer.
- Applies to the shared ST code editor used by PROGRAM, FUNCTION_BLOCK, and FUNCTION POUs.

## Verification
- `npm test`: 17 passing.
- `npm run test:plugins`: 2 passing.
- `node --check` passed for server and changed frontend modules.
