# System Settings and IEC Library — 2026-12-14

## System settings
- Added persistent `system-settings.json` with defaults resolved from the existing platform toolchain layout.
- Added GET/POST `/api/system-settings`.
- Configurable paths: TinyCC (`tcc`), MatIEC (`iec2c`), MatIEC standard library directory.
- Saving settings updates the active SoftPlcEngine compiler paths; no server restart is required for subsequent compile requests.
- Theme selection is stored in system settings and applied on startup.

## Header / navigation
- Removed the Online action button from the top toolbar.
- Replaced the theme toggle with a System Settings entry.
- Removed the duplicate Library pane from the bottom of Project Explorer; Library is represented in the project tree.

## IEC Library
- Added tree sections for Standard FB, Standard Functions and User FB.
- Standard catalog includes common IEC timer, counter, edge-trigger and bistable blocks, plus common math, selection, bit-string, string and conversion functions.
- Library entries support drag-and-drop to the ST code editor or click-to-insert.
- Insertion dialog asks for the FB instance name or function result variable.
- FB insertion adds a variable declaration and an ST invocation.
- Added persistent user FB catalog under `libraries/user`, with create, edit, delete and insert actions. Inserting a user FB also copies its source into the active project.

## Verification
- `node --check` passed for server and all frontend JavaScript modules.
- `npm test`: 17/17 passed.
- `npm run test:plugins`: 2/2 passed.
- Browser interaction, MatIEC compile and native Runtime startup were not executed in this environment.
