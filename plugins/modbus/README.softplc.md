# Modbus IntraSCADA plugin in SoftPLC

The original IntraSCADA v5 Modbus driver is kept under `driver/` without source changes. The SoftPLC host supplies a small `ih-plugin-api` compatibility shim and runs the driver in a separate Node.js child process.

1. Install the driver's own dependencies:
   `cd plugins/modbus/driver && npm install --omit=dev`
2. Edit `plugins/modbus/config.json`:
   - set `enabled` to `true`;
   - set `params.host`, `params.port`, and other Modbus parameters;
   - configure `channels` using the driver's channel schema;
   - add `mappings` from channel IDs to IEC variables.
3. Restart SoftPLC.

Mapping example:

```json
{ "channelId": "1", "variable": "IN_Temperature", "direction": "input", "scale": 1, "offset": 0 }
```

- `input`: plugin telemetry updates the IEC input via `SoftPlcEngine.writeInputs()`.
- `output`: a changed IEC output is sent to the plugin as an `onAct` command.
- `scale` and `offset` apply as `IEC value = plugin value * scale + offset` for input, and inverse conversion for output.

Only mapped values are transferred. Input mappings must target variables present in the compiled `engine.meta.inputs`; output mappings must target keys returned by `engine.readOutputs()`. Check the runtime log for rejected mappings.

The included example channel is a template, not a verified device configuration. Modbus hardware, addressing, byte order, and register scaling must be validated against the actual slave device. The plugin is disabled by default.
