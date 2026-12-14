# SoftPLC — System Settings and Library Tree

## Library drag & drop
- Standard FB and Standard Functions are draggable entries directly under the Library node in Project Explorer.
- Expanding a library category no longer switches away from the active ST editor; the editor remains the drop target.
- Dropping/clicking a FB asks for an instance name, appends an instance declaration in a dedicated `VAR` section, and inserts the FB call at the editor selection.
- Dropping/clicking a function asks for result variable, result type, and arguments; it declares the result variable and inserts the call at the editor selection.
- User library entries are loaded into the tree; create/edit/delete refreshes the tree.

## System Settings
- Added project and library roots.
- Added log level and log file path; configured console messages are written to the selected file.
- Added shared HTTP/WebSocket port. Port changes require server restart.
- Added live telemetry broadcast interval.
- Added WebSocket ping/pong watchdog.
- Added automatic ZIP project backups with interval, retention count, and destination directory.
- Added toolchain/path diagnostics for tcc, iec2c, MatIEC library, project/library and backup directories.
- Theme remains in System Settings.

## README
- Restored the uploaded README as the base document and merged the existing project README's architecture, UI, task, telemetry and validation notes.
- Updated UI/settings/library documentation and current automated test counts.

## Validation
- `node --check server.js` passed.
- `node --check` passed for all `public/js/*.js`.
- HTML parser check passed for `public/index.html`.
- `npm test`: 17 passed.
- `npm run test:plugins`: 2 passed.
- Full browser drag/drop interaction, server startup, native MatIEC/TinyCC compilation and real PLC runtime were not executed in this environment; dependencies `ws`, `adm-zip`, and `koffi` are not installed here.
