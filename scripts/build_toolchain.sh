#!/usr/bin/env bash
set -euo pipefail

# Build target-specific TinyCC and prepare MatIEC for the selected target.
# Supported release targets: Windows x64, macOS ARM64, Linux x64 and Linux ARM64.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:?Usage: scripts/build_toolchain.sh <platform-key>}"
WORK="${ROOT}/.toolchain-build/${TARGET}"
PREFIX="${WORK}/tinycc-install"
OUT="${ROOT}/toolchain/${TARGET}"
JOBS="${BUILD_JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)}"

case "${TARGET}" in
  win32-x64|macos-arm64|linux-x64|linux-arm64) ;;
  *) echo "Unsupported target: ${TARGET}" >&2; exit 2 ;;
esac

mkdir -p "${WORK}" "${PREFIX}" "${OUT}" "${ROOT}/licenses"

# Prepare MatIEC from the matching prebuilt release asset.
{
  # MSYS2's default PATH can hide the Windows Node installation supplied by setup-node.
  NODE_CMD="${NODE_BINARY:-}"
  if [[ -z "${NODE_CMD}" ]]; then
    NODE_CMD="$(command -v node 2>/dev/null || command -v node.exe 2>/dev/null || true)"
  fi
  if [[ -z "${NODE_CMD}" ]] && command -v where.exe >/dev/null 2>&1; then
    NODE_WIN="$(where.exe node.exe 2>/dev/null | head -n 1 | tr -d '\r')"
    if [[ -n "${NODE_WIN}" ]] && command -v cygpath >/dev/null 2>&1; then
      NODE_CMD="$(cygpath -u "${NODE_WIN}")"
    else
      NODE_CMD="${NODE_WIN}"
    fi
  fi
  if [[ -z "${NODE_CMD}" ]]; then
    echo "Node.js executable not found. Ensure actions/setup-node ran and its PATH is inherited by MSYS2." >&2
    exit 127
  fi
  "${NODE_CMD}" "${ROOT}/scripts/fetch-matiec-release.js" "${TARGET}"
}

# Build TinyCC on a native runner matching the target platform.
if [[ ! -d "${WORK}/tinycc-src/.git" ]]; then
  git clone --depth 1 https://github.com/TinyCC/tinycc.git "${WORK}/tinycc-src"
fi
(
  cd "${WORK}/tinycc-src"
  ./configure --prefix="${PREFIX}"
  make -j"${JOBS}"
  make install
)

if [[ "${TARGET}" == win32-* ]]; then
  TCC="${PREFIX}/bin/tcc.exe"
  [[ -f "${TCC}" ]] || TCC="${WORK}/tinycc-src/tcc.exe"
  [[ -f "${TCC}" ]] || { echo "TinyCC build did not produce tcc.exe" >&2; exit 1; }
  cp "${TCC}" "${OUT}/tcc.exe"
else
  TCC="${PREFIX}/bin/tcc"
  [[ -f "${TCC}" ]] || TCC="${WORK}/tinycc-src/tcc"
  [[ -f "${TCC}" ]] || { echo "TinyCC build did not produce tcc" >&2; exit 1; }
  cp "${TCC}" "${OUT}/tcc"
  chmod +x "${OUT}/tcc" "${OUT}/iec2c"
fi

if [[ -f "${WORK}/tinycc-src/COPYING" ]]; then
  cp "${WORK}/tinycc-src/COPYING" "${ROOT}/licenses/TINYCC-COPYING"
fi
# Normalize TinyCC runtime files. Install layouts differ between Unix and
# MSYS2/Windows; the runtime itself expects lib/tcc/libtcc1.a.
RUNTIME_INCLUDE="${OUT}/tcc_runtime/include"
RUNTIME_LIB="${OUT}/tcc_runtime/lib/tcc"
mkdir -p "${RUNTIME_INCLUDE}" "${RUNTIME_LIB}"
if [[ -d "${PREFIX}/include" ]]; then
  cp -R "${PREFIX}/include/." "${RUNTIME_INCLUDE}/"
fi

# Locate the architecture-specific TinyCC helper archive in either the
# install prefix or the source/build tree. Do not silently package an empty
# runtime directory: compilation of generated PLC code may require libtcc1.
TCC_RUNTIME_ARCHIVE=""
for candidate in \
  "${PREFIX}/lib/tcc/libtcc1.a" \
  "${PREFIX}/lib/libtcc1.a" \
  "${WORK}/tinycc-src/libtcc1.a" \
  "${WORK}/tinycc-src/lib/libtcc1.a"; do
  if [[ -s "${candidate}" ]]; then TCC_RUNTIME_ARCHIVE="${candidate}"; break; fi
done
if [[ -z "${TCC_RUNTIME_ARCHIVE}" ]]; then
  TCC_RUNTIME_ARCHIVE="$(find "${PREFIX}" "${WORK}/tinycc-src" -type f -name 'libtcc1.a' -size +0c -print -quit 2>/dev/null || true)"
fi
if [[ -n "${TCC_RUNTIME_ARCHIVE}" ]]; then
  cp "${TCC_RUNTIME_ARCHIVE}" "${RUNTIME_LIB}/libtcc1.a"
else
  echo "TinyCC runtime archive libtcc1.a was not produced. Install prefix: ${PREFIX}; source: ${WORK}/tinycc-src" >&2
  find "${PREFIX}" "${WORK}/tinycc-src" -maxdepth 4 -type f \
    \( -name 'libtcc1.a' -o -name 'tcclib.h' -o -name 'stddef.h' \) -print 2>/dev/null || true
  exit 1
fi

# Fail early if the compiler binary from the release is not executable/usable.
if [[ "${TARGET}" == win32-* ]]; then
  test -s "${OUT}/iec2c.exe"
else
  test -x "${OUT}/iec2c"
fi

echo "Toolchain ready for ${TARGET}: prebuilt MatIEC + native TinyCC"
