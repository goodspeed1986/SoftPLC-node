# MatIEC library layout compatibility fix

- Fixed `scripts/package-toolchain.js`: it no longer assumes MatIEC headers must be under `toolchain/matiec/lib/C`.
- Accepts both supported archive layouts: headers directly in `lib/` and headers in `lib/C/`.
- Adds the detected library layout to `toolchain/manifest.json`.
- Fails with a useful diagnostic listing the library contents if no standard MatIEC header is found.
- Adds `lib/C` as an additional TinyCC include directory when present; keeps the root include directory for both layouts.
- Adds a workflow diagnostic step to print the extracted MatIEC library structure before packaging.
