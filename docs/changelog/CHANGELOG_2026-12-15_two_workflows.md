# CI/CD split into Toolchain and Application workflows

- Replaced the monolithic standalone workflow with two manually triggered workflows.
- `build-toolchain.yml` builds MatIEC and TinyCC on native runners for Windows x64, macOS ARM64, Linux x64 and Linux ARM64. Linux ARMv7 is excluded for now.
- Each toolchain target is packaged as `softplc-toolchain-<target>.zip`, with a manifest and SHA256 checksums, and can be published under `toolchain-vX.Y.Z`.
- `build-standalone.yml` downloads a selected Toolchain Release, verifies its checksums, runs tests and builds a platform-specific Node.js SEA executable.
- Backend JavaScript modules are bundled and embedded in the executable; runtime assets, Koffi, an unmodified Node.js runtime for plugin child processes and the target Toolchain remain as adjacent files in the application directory. The packaged server opens the Web IDE in the default browser.
- Application packages can be published as `vX.Y.Z` after all four targets build successfully: Windows Inno Setup EXE, macOS DMG and Linux DEB packages for amd64/arm64.
- Windows UCRT64 installation uses the valid `mingw-w64-ucrt-x86_64-gcc` package; no nonexistent `gcc-c++` package is requested.
