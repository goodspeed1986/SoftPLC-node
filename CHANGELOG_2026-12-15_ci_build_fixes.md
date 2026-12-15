# CI standalone build fixes — 2026-12-15

- Updated the macOS ARM64 runner from the retired `macos-14` label to `macos-15`.
- Configured MSYS2 to inherit the host PATH and made the toolchain script resolve `node`/`node.exe` explicitly, including the Windows `where.exe` fallback.
- Hardened MatIEC source-header discovery: follows symlinked directories, searches for the standard IEC headers independent of the exact nested `lib` layout, and tries both GitHub codeload and archive URLs for the matching release tag.
- Kept the workflow manual-only (`workflow_dispatch`); no `push` trigger was added.
