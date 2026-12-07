# SoftPLC Plugin Host / Modbus integration patch

Patch overlay for the supplied SoftPLC Runtime v1.7 source snapshot.

## Replace
- `server.js` — wires PluginHost and IoManager into server lifecycle and WebSocket telemetry.
- `README.md` — adds verified architecture, setup, mapping, limits, and file catalog.
- `package.json` — adds `npm run test:plugins` only; no root runtime dependencies added.

## Add
- `plugin-host.js`
- `io-manager.js`
- `plugins/ih-plugin-api/index.js`
- `plugins/modbus/config.json`
- `plugins/modbus/plugin.json`
- `plugins/modbus/README.softplc.md`
- `plugins/modbus/driver/` — original driver source/configuration from ih-v5-modbus-plugin-5.6.10.zip (without node_modules)
- `test/plugin-integration.test.js`
- `test/fixtures/fake-plugin.js`

## Apply
1. Back up the current project.
2. Extract this archive into the SoftPLC project root and allow the listed files to be replaced.
3. Install driver-specific dependencies:
   `cd plugins/modbus/driver && npm install --omit=dev`
4. Configure `plugins/modbus/config.json`. Keep `enabled: false` until host, port, channels and mappings have been checked.
5. Run `npm run test:plugins` from project root, then start SoftPLC.

The archive is an overlay patch, not a complete SoftPLC distribution. It intentionally does not replace `index.js`, `codegen.js`, `bundler.js`, `modbus.js`, toolchain binaries, project files, or native runtime sources.
