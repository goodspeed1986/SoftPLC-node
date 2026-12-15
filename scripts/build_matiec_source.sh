#!/usr/bin/env bash
set -euo pipefail

# Cross-build MatIEC (iec2c) from source for ARMv7 hard-float.
# This path deliberately does not query GitHub Releases or download release assets.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:?Usage: scripts/build_matiec_source.sh linux-arm}"
[[ "$TARGET" == "linux-arm" ]] || { echo "Source cross-build is currently supported only for linux-arm (got: $TARGET)" >&2; exit 2; }

REPOSITORY="${MATIEC_REPOSITORY:-Autonomy-Logic/matiec}"
SOURCE_REF="${MATIEC_SOURCE_REF:-}"
WORK="${ROOT}/.toolchain-build/${TARGET}/matiec-source"
SRC="${WORK}/src"
PREFIX="${WORK}/install"
OUT="${ROOT}/toolchain/${TARGET}"
CROSS="${CROSS_COMPILE:-arm-linux-gnueabihf-}"
JOBS="${BUILD_JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)}"

for tool in "${CROSS}gcc" "${CROSS}g++" "${CROSS}ar" "${CROSS}ranlib" git autoreconf make; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Required build tool not found: $tool" >&2; exit 127; }
done

mkdir -p "$WORK" "$PREFIX" "$OUT"
if [[ ! -d "$SRC/.git" ]]; then
  rm -rf "$SRC"
  echo "Cloning MatIEC ${REPOSITORY} source (release assets are not queried)"
  git clone --depth 1 "https://github.com/${REPOSITORY}.git" "$SRC"
fi
if [[ -n "$SOURCE_REF" ]]; then
  echo "Checking out MatIEC source ref: ${SOURCE_REF}"
  git -C "$SRC" fetch --depth 1 origin "$SOURCE_REF"
  git -C "$SRC" checkout --detach FETCH_HEAD
elif [[ -d "$SRC/.git" ]]; then
  git -C "$SRC" pull --ff-only
fi

# MatIEC's documented build sequence is autoreconf -i, ./configure, make.
# Cross mode prevents configure from attempting to execute ARM binaries on x86_64.
(
  cd "$SRC"
  autoreconf -i
  BUILD_TRIPLET="$(gcc -dumpmachine)"
  export CC="${CROSS}gcc"
  export CXX="${CROSS}g++"
  export AR="${CROSS}ar"
  export RANLIB="${CROSS}ranlib"
  export CFLAGS="${CFLAGS:--O2 -pipe -march=armv7-a -mfpu=vfpv3-d16 -mfloat-abi=hard}"
  export CXXFLAGS="${CXXFLAGS:--O2 -pipe -march=armv7-a -mfpu=vfpv3-d16 -mfloat-abi=hard}"
  export LDFLAGS="${LDFLAGS:--Wl,--as-needed}"
  ./configure --build="$BUILD_TRIPLET" --host=arm-linux-gnueabihf --prefix="$PREFIX"
  make -j"$JOBS"
)

IEC2C="${SRC}/iec2c"
[[ -x "$IEC2C" ]] || { echo "MatIEC source build completed without executable: $IEC2C" >&2; exit 1; }

# Refuse to package a host x86_64 executable by mistake.
if command -v file >/dev/null 2>&1; then
  DESCRIPTION="$(file -b "$IEC2C")"
  echo "Built iec2c: $DESCRIPTION"
  [[ "$DESCRIPTION" == *ARM* || "$DESCRIPTION" == *arm* ]] || {
    echo "Cross-build produced a non-ARM iec2c executable: $DESCRIPTION" >&2
    exit 1
  }
fi

LIB_DIR="${SRC}/lib"
[[ -d "$LIB_DIR" ]] || { echo "MatIEC source tree does not contain lib/: $LIB_DIR" >&2; exit 1; }
install -m 0755 "$IEC2C" "$OUT/iec2c"
rm -rf "$ROOT/toolchain/matiec/lib"
mkdir -p "$ROOT/toolchain/matiec"
mkdir -p "$ROOT/toolchain/matiec/lib"
cp -RL "$LIB_DIR/." "$ROOT/toolchain/matiec/lib/"

for license_file in COPYING COPYING.txt LICENSE LICENSE.txt; do
  if [[ -f "$SRC/$license_file" ]]; then
    mkdir -p "$ROOT/licenses"
    cp "$SRC/$license_file" "$ROOT/licenses/MATIEC-COPYING"
    break
  fi
done

echo "MatIEC source cross-build ready for ${TARGET}: ${OUT}/iec2c"
echo "Source revision: $(git -C "$SRC" rev-parse HEAD)"
