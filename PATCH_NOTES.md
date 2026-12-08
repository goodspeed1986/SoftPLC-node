# SoftPLC I/O Mapping patch — 2026-12-08

## Files to merge into the project

- `codegen.js` — exports GVL `%I` globals as native input slots and writes them through MatIEC global accessors; input bridge accepts full IEC paths and publishes one sequence per batch.
- `io-manager.js` — new mapping resolver, validation, transforms, quality/timeout policies, input batching and output IPC.
- `plugin-host.js` — keeps the loaded configuration available to the runtime/mapping manager.
- `server.js` — wires configured channels into I/O Manager, publishes mapping telemetry and exposes mapping configuration endpoints.
- `plugins/modbus/config.json` — the supplied configuration, with the original `enabled: false` retained and a compatibility quality policy added to its mapping.
- `package.json` — adds `npm test` while preserving the original dependency set and Node >=18 requirement.
- `test/` — Force/Online Change regression tests plus new I/O mapping and GVL input tests.
- `index.js`, `bundler.js`, `README.md` — included as the matching base files/documentation; index.js and bundler.js were not changed by this patch.

## Important integration notes

This is a runtime/backend patch, not a full project export. It does not contain the Modbus driver implementation, `plugins/ih-plugin-api`, MatIEC/TinyCC toolchain binaries, project ST/GVL files, or a separately located `public/index.html`.

The Web-IDE mapping UI is not modified here. The runtime exposes `GET/POST /api/io-mappings` so the UI can enumerate IEC variables/channels, edit mappings and display resolution/quality status. Integrate the UI into the actual `public/index.html` used by the deployment after confirming that file's current version.

Numeric `chstatus` meanings are not inferred. Configure `quality.goodValues` / `quality.badValues` from the actual driver contract and set `quality.strict: true` when unknown statuses must be rejected. The supplied legacy mapping remains permissive (`strict: false`) to avoid changing existing driver behavior without its source.

No real MatIEC/TinyCC compilation or hardware Modbus integration test was run in this environment. Tests cover JS behavior, generated-C content and the SharedArrayBuffer bridge layout.
