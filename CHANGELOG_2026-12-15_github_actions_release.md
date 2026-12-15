# GitHub Actions Standalone Release Pipeline

- Added manual `workflow_dispatch` workflow for Windows x64, macOS ARM64, Linux x64, Linux ARM64, and Linux ARMv7 (QEMU).
- Builds MatIEC and TinyCC from upstream sources on the matching runner/architecture.
- Installs Node dependencies on the target runner so native Koffi is target-compatible.
- Packages the matching Node.js executable with SoftPLC runtime, frontend, dependencies, and toolchain.
- Uploads per-platform archives as workflow artifacts; optionally publishes a GitHub Release for a complete matrix build.
- Added package validation for runtime files, native Koffi loading, MatIEC, TinyCC, and MatIEC library directory.
- Documented why the first production package uses a self-contained directory instead of pkg or SEA.
