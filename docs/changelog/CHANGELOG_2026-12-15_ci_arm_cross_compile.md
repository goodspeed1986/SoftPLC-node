# CI fixes — Windows package and Linux ARM cross compilation

- Removed the unavailable MSYS2 package `mingw-w64-ucrt-x86_64-gcc-c++`; the UCRT64 GCC package provides the C and C++ compilers.
- Replaced the QEMU ARMv7 job with an `ubuntu-24.04` matrix target.
- Linux ARM64 and ARMv7 now use GNU cross toolchains (`aarch64-linux-gnu-` and `arm-linux-gnueabihf-`) to build TinyCC for the target CPU.
- ARM packaging downloads the matching official Node.js runtime archive instead of copying the x86_64 runner's Node binary.
- Linux ARM targets use the standard Ubuntu x64 runner; no QEMU action remains.

The GitHub Actions workflow was syntax-checked locally; actual hosted builds were not executed here.
