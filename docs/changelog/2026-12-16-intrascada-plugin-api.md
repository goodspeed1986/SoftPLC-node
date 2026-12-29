# 2026-12-16 — IntraSCADA Plugin API compatibility

- Added recognition and installation of IntraSCADA packages (`manifest.json`, `<plugin>.ih`, `<plugin>.json`, module and bundled dependencies) alongside native SoftPLC plugin packages.
- Added a `pluginapi/index.js` compatibility shim for the documented JavaScript child-process IPC API.
- Added handling for IntraSCADA `get`, `data`, `act`, `command`, `response`, `debug`, `procinfo`, `working`, and dynamic `channels` messages.
- Added channel namespacing by plugin instance and routing of mapped IEC outputs back as IntraSCADA `act` messages.
- Added per-instance parameter/channel configuration, `single=0` multi-instance creation, and support for `spawn=1` JSON-lines stdin/stdout transport.
- Added API endpoints and Plugin Manager controls for configuring instances and creating additional instances.
- Updated README to explicitly state that SoftPLC uses plugins based on the IntraSCADA Plugin API.
- Compatibility scope is limited to the documented plugin runtime/driver API. IntraSCADA project/device databases, history, visualization/admin forms and credential vault are not emulated.
