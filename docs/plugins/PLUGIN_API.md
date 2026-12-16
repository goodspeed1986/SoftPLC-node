# SoftPLC Plugin API v1

## Package layout

```text
my-driver/
├── plugin.json
├── index.js
└── node_modules/       # optional, dependencies bundled by plugin publisher
```

`plugin.json` is required. `id` is a stable lowercase identifier (2–64 chars, `[a-z0-9._-]`), `name`, `version`, `apiVersion: 1`, and `entry` are required. `defaultConfig` is merged with the user's private config. The user config is stored outside the package and survives plugin upgrades.

```json
{
  "id": "example.simulator",
  "name": "Example Simulator",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "index.js",
  "enabled": false,
  "channels": [{ "id": "temperature", "title": "Temperature", "vartype": "REAL", "direction": "input" }],
  "defaultConfig": { "periodMs": 250 }
}
```

## Lifecycle and handshake

The host forks `entry` with the packaged Node executable when available. IPC is enabled on the child process. The host sends `softplc:configure` after spawn:

```js
{ type: 'softplc:configure', apiVersion: 1, pluginId: 'example.simulator', config: { periodMs: 250 } }
```

The plugin should reply with `softplc:hello` and then `softplc:ready`:

```js
process.send({ type: 'softplc:hello', apiVersion: 1 });
process.send({ type: 'softplc:ready' });
```

If channels are dynamic, publish them with `io:channels`. IDs are local to the plugin; the host namespaces them as `<pluginId>:<localId>`.

## I/O messages

Input data:

```js
process.send({ type: 'io:input', items: [
  { id: 'temperature', value: 21.5, quality: 'GOOD' }
] });
```

Accepted quality values include booleans and the textual statuses interpreted by the configured I/O quality policy. The host timestamps reception; a plugin should send fresh values only when the driver has a valid sample.

Output data arrives as:

```js
{ type: 'io:output', items: [{ id: 'valve', channelId: 'valve', value: true }] }
```

Commands can be sent by the host using `plugin:command`; a plugin can answer with `plugin:response` and the same `requestId`. Log and status messages use `plugin:log` and `plugin:status`.

## Shutdown and reliability

On disable or Runtime shutdown, the host sends `softplc:shutdown`. A plugin should stop polling, close sockets/serial ports, flush state, and exit. The host supervises unexpected exits with bounded exponential restart. `config.autoRestart: false` disables automatic restart; `config.maxRestarts` controls the restart limit.

## Real-time boundary

A plugin must not execute inside PLC scan. All fieldbus/network operations run in the child process. The host transfers input data to I/O Manager, which validates mapping, type, direction, and quality and stages a batch for the next scan boundary. PLC outputs are collected after scan and dispatched asynchronously over IPC. Never block the scan thread waiting for plugin acknowledgement.

## Security and packaging

Plugin ZIPs are path-validated and bounded by archive entry count and expanded size. The host does not install dependencies or run package lifecycle scripts. Publish dependencies inside the plugin package. Plugins execute with the permissions of the SoftPLC process; install only trusted packages. The plugin API version is checked during handshake.

## IntraSCADA plugin compatibility

The SoftPLC-native API above remains supported for new native extensions. For existing third-party drivers, SoftPLC also accepts packages built against the **IntraSCADA Plugin API**. See [`INTRASCADA_COMPATIBILITY.md`](INTRASCADA_COMPATIBILITY.md) for package layout, IPC behavior, channel mapping, and compatibility boundaries. Prefer installing existing IntraSCADA packages unchanged rather than porting them to the SoftPLC-native API.
