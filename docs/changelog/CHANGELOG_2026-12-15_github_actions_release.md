# GitHub Actions Standalone Release Pipeline

- Manual `workflow_dispatch` workflow for Windows x64, macOS ARM64, Linux x64, Linux ARM64, and Linux ARMv7 (QEMU).
- Downloads prebuilt `iec2c` and MatIEC `lib/` headers from the latest (or explicitly pinned) GitHub Release of `Autonomy-Logic/matiec`; MatIEC is not compiled from source in the SoftPLC release workflow.
- Builds TinyCC natively on the matching runner/architecture.
- Installs Node dependencies on the target runner so native Koffi is target-compatible.
- Packages the matching Node.js executable with SoftPLC runtime, frontend, dependencies, and toolchain.
- Uploads per-platform archives as workflow artifacts; optionally publishes a GitHub Release for a complete matrix build.
- Added package validation for runtime files, native Koffi loading, MatIEC, TinyCC, and MatIEC library directory.
- MatIEC release asset selection is platform-aware and reports all available upstream asset names if the upstream naming convention cannot be matched; `MATIEC_ASSET_URL` is supported as an explicit override.
- Documented why the first production package uses a self-contained directory instead of pkg or SEA.


## Manual-only trigger
- Removed automatic `push` trigger for `main` and `master`.
- Workflow starts only via `workflow_dispatch` (Actions → Run workflow).
- Platform selection and optional GitHub Release publishing remain manual.
