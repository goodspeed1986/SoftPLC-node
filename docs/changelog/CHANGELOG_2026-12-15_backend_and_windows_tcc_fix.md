# Backend layout and Windows TinyCC runtime fix — 2026-12-15

- TinyCC build now normalizes its runtime library layout to `tcc_runtime/lib/tcc/libtcc1.a`.
- Runtime archive discovery checks the install prefix and TinyCC source/build tree; the build fails early with a diagnostic if `libtcc1.a` is absent.
- Toolchain packaging validates the actual TinyCC runtime archive instead of merely requiring an arbitrary `lib` directory.
- CI diagnostics print the contents of the platform TinyCC runtime directory before packaging.
- Backend implementation modules moved to `backend/`; root CommonJS shims preserve legacy imports.
- Runtime packaging now includes `backend/`; app SEA bundling continues through the root `server.js` entry point.
- Platform/app-root resolution was adjusted so moving modules does not change application data, plugin, public, or toolchain paths.

Validation: syntax checks and repository tests are recorded in the delivery summary. GitHub Actions and native MatIEC/TinyCC compilation have not been executed in this environment.
