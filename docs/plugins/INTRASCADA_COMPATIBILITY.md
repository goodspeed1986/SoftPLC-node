# IntraSCADA Plugin API compatibility

SoftPLC runs compatible IntraSCADA JavaScript plugins as isolated child processes. The adapter implements the documented IntraSCADA Plugin API IPC contract used by field drivers; it is not a reimplementation of the IntraSCADA SCADA server.

## Package recognition

A package is recognized by `manifest.json`, an `<id>.ih` shortcut, and its module. If present, `<id>.json` is read as the parameter/channel schema. `manifest.module` can be a string or a platform/architecture map. When omitted, `index.js` is used. `manifest.spawn=0` launches a Node.js plugin with `fork()` and IPC; `manifest.spawn=1` launches the selected module with JSON-lines stdin/stdout transport.

## JavaScript API surface

The shim exposes:

- Parameters and channel catalog: `params.get`, `channels.get`, `channels.onChange`.
- Driver handlers: `onAct`, `onCommand`, `onStop`, `onScan`, `onChange`, `onSub`, `onDbwritten`.
- Data and control: `sendData`, `sendArchive`, `sendLog`, `sendCommand`, `sendResponse`, `sendWorkingState`, `send`, `log`, `exit`.
- Basic utility methods: `getPassword` (pass-through only), `compareVersion`, and `logger.setParams` (accepted as a host log configuration hint).
- Data access method names `devhard.get`, `extra.get`, `persistent.get`, `places.get`, `devices.get`, `nodes.get`, and `get` are present. Where SoftPLC has no equivalent IntraSCADA database/service, these calls return empty collections or limited SoftPLC system metadata.

For `params.get`, the adapter returns a flat parameter object and also includes a `.data` copy for compatibility with plugin code that reads `plugin.params.data`. `channels.get` returns configured readable channels. `sendData` accepts `{id,value,ts,chstatus}` records. Channel IDs are namespaced in SoftPLC as `<instanceId>:<localChannelId>`.

## Runtime bridge

- IntraSCADA `get` requests are answered by the host with instance parameters and channel data.
- IntraSCADA `data` packets are forwarded to `IoManager`.
- IEC output mappings are translated to `act` messages containing the complete configured channel object and its new `value`.
- `command` messages preserve `unit`, `command`, `data`, and `uuid` semantics.
- `procinfo`, `debug`, `working`, `response`, and dynamic `channels` messages are handled by the host.
- Plugins execute outside the native PLC scan thread. Inputs are staged through `IoManager`; outputs are dispatched asynchronously after scan completion.

## Configuration and instances

`<plugin>.json` provides `params`, `chpattern`, and `chdefault`; `manifest.json` may provide `default_channel`. SoftPLC creates a default channel and derives parameter defaults from each schema field's `val`. Each instance has a separate JSON file under the configured plugin configuration directory. Packages with `single=0` support multiple instances; package files and their `node_modules` are shared by instances.

The current editor exposes instance parameters and channels as JSON because IntraSCADA's dynamic form renderer is not part of SoftPLC. The schema files are retained unchanged, so values can be edited using the field names and types declared by the original plugin.

## Deliberate compatibility limits

SoftPLC does not emulate IntraSCADA's device/place database, historical database, dashboards, visual scripts, server-side CRUD, encrypted credential vault, admin forms, or the full IntraSCADA server API. `getPassword` currently returns the configured value as-is; do not put production secrets into plugin parameters until a SoftPLC credential vault is implemented. A plugin that depends on those platform services may need a dedicated SoftPLC adapter. Native `spawn=1` modules require a matching executable for the target platform. Plugin packages are trusted executable code and run with the permissions of the SoftPLC service account.
