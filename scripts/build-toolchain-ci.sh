#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:?Usage: build-toolchain-ci.sh <platform-key>}"
WORK="${ROOT}/.toolchain-build/${TARGET}"
PREFIX="${WORK}/install"
OUT="${ROOT}/toolchain"
JOBS="${BUILD_JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)}"

case "${TARGET}" in
  win32-x64|macos-arm64|linux-x64|linux-arm64|linux-arm) ;;
  *) echo "Unsupported target: ${TARGET}" >&2; exit 2 ;;
esac

mkdir -p "${WORK}" "${PREFIX}" "${OUT}/${TARGET}" "${OUT}/matiec" "${ROOT}/licenses"

if [[ ! -d "${WORK}/matiec/.git" ]]; then
  git clone --depth 1 https://github.com/beremiz/matiec.git "${WORK}/matiec"
fi
(
  cd "${WORK}/matiec"
  autoreconf -i
  ./configure --prefix="${PREFIX}"
  make -j"${JOBS}"
)

IEC2C="${WORK}/matiec/iec2c"
if [[ "${TARGET}" == win32-* && ! -f "${IEC2C}.exe" && -f "${IEC2C}" ]]; then
  cp "${IEC2C}" "${IEC2C}.exe"
fi
if [[ -f "${IEC2C}.exe" ]]; then
  cp "${IEC2C}.exe" "${OUT}/${TARGET}/iec2c.exe"
elif [[ -f "${IEC2C}" ]]; then
  cp "${IEC2C}" "${OUT}/${TARGET}/iec2c"
else
  echo "MatIEC build did not produce iec2c" >&2; exit 1
fi
rm -rf "${OUT}/matiec/lib"
cp -R "${WORK}/matiec/lib" "${OUT}/matiec/lib"
if [[ -f "${WORK}/matiec/COPYING" ]]; then cp "${WORK}/matiec/COPYING" "${ROOT}/licenses/MATIEC-COPYING"; fi

if [[ ! -d "${WORK}/tinycc/.git" ]]; then
  git clone --depth 1 https://github.com/TinyCC/tinycc.git "${WORK}/tinycc"
fi
(
  cd "${WORK}/tinycc"
  ./configure --prefix="${PREFIX}"
  make -j"${JOBS}"
  make install
)

if [[ "${TARGET}" == win32-* ]]; then
  TCC="${PREFIX}/bin/tcc.exe"
  [[ -f "${TCC}" ]] || TCC="${WORK}/tinycc/tcc.exe"
  cp "${TCC}" "${OUT}/${TARGET}/tcc.exe"
else
  TCC="${PREFIX}/bin/tcc"
  [[ -f "${TCC}" ]] || TCC="${WORK}/tinycc/tcc"
  cp "${TCC}" "${OUT}/${TARGET}/tcc"
  chmod +x "${OUT}/${TARGET}/tcc" "${OUT}/${TARGET}/iec2c"
fi

if [[ -f "${WORK}/tinycc/COPYING" ]]; then cp "${WORK}/tinycc/COPYING" "${ROOT}/licenses/TINYCC-COPYING"; fi
mkdir -p "${OUT}/${TARGET}/tcc_runtime"
cp -R "${PREFIX}/include/." "${OUT}/${TARGET}/tcc_runtime/include/"
if [[ -d "${PREFIX}/lib/tcc" ]]; then
  mkdir -p "${OUT}/${TARGET}/tcc_runtime/lib"
  cp -R "${PREFIX}/lib/tcc" "${OUT}/${TARGET}/tcc_runtime/lib/"
fi

echo "Built MatIEC + TinyCC for ${TARGET}"
