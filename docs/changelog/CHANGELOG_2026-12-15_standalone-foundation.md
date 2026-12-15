# Standalone foundation — 2026-12-15

## Implemented

- Added `platform-manager.js`: OS/architecture detection, standard per-user paths, portable mode via `portable.flag`, and environment overrides.
- Added `storage-manager.js`: directory initialization, atomic JSON writes, and non-destructive migration of legacy `projects`, `libraries`, `backups`, and `system-settings.json` from the application folder.
- Server now stores system settings in the OS-specific config directory, projects in the user Projects directory, builds in the OS cache, logs in the OS state/log directory, and backups in the user data directory.
- `SoftPlcEngine` toolchain resolution now supports `toolchain/<platform>/` while retaining legacy `bin/<platform>/` layouts.
- Added `launcher.js`, Windows and POSIX launch scripts, and a standalone folder packager that embeds a target Node executable and copies runtime dependencies/resources.
- Added Platform Manager and Storage Manager tests.
- Extended README with installation paths, portable mode, environment variables, and packaging instructions.

## Not yet a release installer

This change prepares the source tree and packaging workflow. It does not contain signed Windows/macOS installers, AppImage, or prebuilt Node/Koffi/MatIEC/TinyCC binaries for all target architectures. Each target package must be built and tested on a matching runner (or a validated cross-build environment).
