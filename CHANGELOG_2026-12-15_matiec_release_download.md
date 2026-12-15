# MatIEC release-based toolchain preparation

- Moved the target toolchain build entry point to `scripts/build_toolchain.sh`.
- Replaced source compilation of MatIEC with downloading prebuilt `iec2c` from `Autonomy-Logic/matiec` GitHub Releases.
- Added platform-aware release asset selection for Windows x64, macOS ARM64, Linux x64, Linux ARM64 and Linux ARMv7.
- Added optional `MATIEC_RELEASE_TAG` pinning and `MATIEC_ASSET_URL` override.
- If the release binary archive does not include MatIEC headers, the script downloads the source archive for the same release tag only to obtain `lib/`; it does not compile MatIEC.
- TinyCC continues to be built natively on each target runner.
- Updated GitHub Actions to remove MatIEC build prerequisites (`autoconf`, `automake`, `flex`, `bison`) and call `scripts/build_toolchain.sh`.
- Updated package scripts, runtime toolchain path diagnostics and README.
