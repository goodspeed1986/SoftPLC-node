# MatIEC ARMv7 source cross-build

- Fixed the ARMv7 path so `build_toolchain.sh linux-arm` no longer invokes `fetch-matiec-release.js`.
- Added `scripts/build_matiec_source.sh`: clones the configured MatIEC Git repository, optionally checks out `MATIEC_SOURCE_REF`, runs `autoreconf -i`, configures with `--host=arm-linux-gnueabihf`, and cross-compiles `iec2c` using the GNU hard-float ARM toolchain.
- Copies the source tree `lib/` standard library into `toolchain/matiec/lib/`.
- Verifies that the produced compiler is an ARM executable before packaging.
- Added Autotools, Flex, Bison, and `file` dependencies to the Linux Actions build environment.
- Added the `matiec_source_ref` manual workflow input. `matiec_release_tag` and `matiec_asset_url` remain for targets using prebuilt MatIEC assets.
- The actual ARMv7 cross-build still needs to be confirmed by a GitHub Actions run.
