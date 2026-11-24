
#!/usr/bin/env bash
set -Eeuo pipefail
if [[ "$(uname -s)" == "Darwin" ]]; then
    if command -v brew >/dev/null 2>&1; then
        BISON_PREFIX="$(brew --prefix bison)"
        BISON_BIN="$BISON_PREFIX/bin/bison"

        if [[ -x "$BISON_BIN" ]]; then
            export PATH="$BISON_PREFIX/bin:$PATH"
            export BISON="$BISON_BIN"
            export YACC="$BISON_BIN -y"
        else
            echo "[FATAL] Homebrew Bison not found: $BISON_BIN" >&2
            exit 1
        fi
    else
        echo "[FATAL] Homebrew is not installed or not in PATH" >&2
        exit 1
    fi

    hash -r

    echo "[INFO] Bison: $(command -v bison)"
    bison --version | head -n 1
fi
trap 'rc=$?; echo "[FATAL] Error at line ${LINENO}: ${BASH_COMMAND} (exit=${rc})" >&2' ERR
# ==============================================================================
# SoftPLC Toolchain Builder
#
# Компиляторы:
#   - MatIEC (iec2c)
#   - TinyCC (tcc)
#
# Целевые платформы:
#   - linux-x64     x86_64 GNU/Linux
#   - linux-arm64   aarch64 GNU/Linux
#   - linux-arm     ARMv7 GNU/Linux (hard-float)
#   - win32-x64     x86_64 Windows (MinGW-w64)
#   - macos-arm64   Apple Silicon (M1/M2/M3/M4)
#
# Использование:
#   ./build_toolchain.sh
#   ./build_toolchain.sh linux-x64 macos-arm64
#
# Для macos-arm64 необходим Mac с Apple Silicon.
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK_DIR="${SCRIPT_DIR}/_build_work"
OUT_DIR="${SCRIPT_DIR}/bin"

MATIEC_REPO="https://github.com/sm1820/matiec.git"
TINYCC_REPO="https://repo.or.cz/tinycc.git"

# Версии исходников фиксируются коммитами для воспроизводимости.
# При необходимости укажи конкретные SHA.
MATIEC_COMMIT="${MATIEC_COMMIT:-}"
TINYCC_COMMIT="${TINYCC_COMMIT:-}"

# Целевые платформы
if [ "$#" -gt 0 ]; then
    TARGETS=("$@")
else
    TARGETS=(
        "linux-x64"
        "linux-arm64"
        "linux-arm"
        "win32-x64"
        "macos-arm64"
    )
fi

# ==============================================================================
# Вспомогательные функции
# ==============================================================================

log() {
    echo "[$(date '+%H:%M:%S')] $*"
}

die() {
    echo "[ОШИБКА] $*" >&2
    exit 1
}

get_jobs() {
    if command -v nproc >/dev/null 2>&1; then
        nproc
    elif command -v sysctl >/dev/null 2>&1; then
        sysctl -n hw.ncpu
    else
        echo 2
    fi
}

# ==============================================================================
# Проверка целевых платформ
# ==============================================================================

validate_targets() {
    local target

    for target in "${TARGETS[@]}"; do
        case "$target" in
            linux-x64|linux-arm64|linux-arm|win32-x64|macos-arm64)
                ;;
            *)
                die "Неизвестная платформа: ${target}"
                ;;
        esac
    done
}

# ==============================================================================
# Проверка базовых зависимостей
# ==============================================================================

check_deps() {
    local missing=()

    local required=(
        git
        make
        autoconf
        automake
        autoreconf
        flex
        bison
        gcc
        g++
        strip
    )

    if [[ "$(uname -s)" == "Darwin" ]]; then
        required+=(
            clang
            clang++
            xcrun
        )
    fi

    for cmd in "${required[@]}"; do
        if ! command -v "$cmd" >/dev/null 2>&1; then
            missing+=("$cmd")
        fi
    done

    if [ "${#missing[@]}" -ne 0 ]; then
        echo "[ОШИБКА] Не найдены утилиты: ${missing[*]}"
        exit 1
    fi

    if [[ "$(uname -s)" == "Darwin" ]]; then
        xcrun --show-sdk-path >/dev/null 2>&1 || \
            die "Не найден macOS SDK. Установите Xcode Command Line Tools."
    fi
}

# ==============================================================================
# Проверка кросс-компиляторов
# ==============================================================================

check_target_deps() {
    local target="$1"
    local required=()

    case "$target" in
        linux-x64)
            required=(
                gcc
                g++
                strip
            )
            ;;

        linux-arm64)
            required=(
                aarch64-linux-gnu-gcc
                aarch64-linux-gnu-g++
                aarch64-linux-gnu-strip
            )
            ;;

        linux-arm)
            required=(
                arm-linux-gnueabihf-gcc
                arm-linux-gnueabihf-g++
                arm-linux-gnueabihf-strip
            )
            ;;

        win32-x64)
            required=(
                x86_64-w64-mingw32-gcc
                x86_64-w64-mingw32-g++
                x86_64-w64-mingw32-strip
            )
            ;;

        macos-arm64)
            if [[ "$(uname -s)" != "Darwin" ]]; then
                die "macos-arm64 требует сборку на macOS."
            fi

            if [[ "$(uname -m)" != "arm64" ]]; then
                die "macos-arm64 требует Apple Silicon."
            fi

            required=(
                clang
                clang++
                strip
                xcrun
            )
            ;;
    esac

    local cmd

    for cmd in "${required[@]}"; do
        if ! command -v "$cmd" >/dev/null 2>&1; then
            die "Для ${target} не найден инструмент: ${cmd}"
        fi
    done
}

# ==============================================================================
# Загрузка исходников
# ==============================================================================

clone_sources() {
    mkdir -p "$WORK_DIR"

    if [ ! -d "${WORK_DIR}/matiec_src/.git" ]; then
        log "Клонирование MatIEC..."

        git clone --depth 1 \
            "$MATIEC_REPO" \
            "${WORK_DIR}/matiec_src"
    fi

    if [ ! -d "${WORK_DIR}/tinycc_src/.git" ]; then
        log "Клонирование TinyCC..."

        git clone --depth 1 \
            "$TINYCC_REPO" \
            "${WORK_DIR}/tinycc_src"
    fi

    if [ -n "$MATIEC_COMMIT" ]; then
        git -C "${WORK_DIR}/matiec_src" fetch origin "$MATIEC_COMMIT"
        git -C "${WORK_DIR}/matiec_src" checkout "$MATIEC_COMMIT"
    fi

    if [ -n "$TINYCC_COMMIT" ]; then
        git -C "${WORK_DIR}/tinycc_src" fetch origin "$TINYCC_COMMIT"
        git -C "${WORK_DIR}/tinycc_src" checkout "$TINYCC_COMMIT"
    fi
}

# ==============================================================================
# Подготовка общей библиотеки IEC 61131-3
# ==============================================================================

prepare_matiec_lib() {
    log "Подготовка библиотеки MatIEC..."

    mkdir -p "${OUT_DIR}/matiec"

    rm -rf "${OUT_DIR}/matiec/lib"

    cp -R \
        "${WORK_DIR}/matiec_src/lib" \
        "${OUT_DIR}/matiec/lib"
}

# ==============================================================================
# Сборка MatIEC (iec2c)
# ==============================================================================

build_matiec() {
    local target="$1"

    local host_flag=""
    local cc="gcc"
    local cxx="g++"
    local ar="ar"
    local ranlib="ranlib"
    local strip_cmd="strip"
    local ext=""
    local ld_flags=""

    case "$target" in

        linux-x64)
            ;;

        linux-arm64)
            host_flag="--host=aarch64-linux-gnu"
            cc="aarch64-linux-gnu-gcc"
            cxx="aarch64-linux-gnu-g++"
            ar="aarch64-linux-gnu-ar"
            ranlib="aarch64-linux-gnu-ranlib"
            strip_cmd="aarch64-linux-gnu-strip"
            ;;

        linux-arm)
            host_flag="--host=arm-linux-gnueabihf"
            cc="arm-linux-gnueabihf-gcc"
            cxx="arm-linux-gnueabihf-g++"
            ar="arm-linux-gnueabihf-ar"
            ranlib="arm-linux-gnueabihf-ranlib"
            strip_cmd="arm-linux-gnueabihf-strip"
            ;;

        win32-x64)
            host_flag="--host=x86_64-w64-mingw32"
            cc="x86_64-w64-mingw32-gcc"
            cxx="x86_64-w64-mingw32-g++"
            ar="x86_64-w64-mingw32-ar"
            ranlib="x86_64-w64-mingw32-ranlib"
            strip_cmd="x86_64-w64-mingw32-strip"
            ext=".exe"
            ld_flags="-static"
            ;;

        macos-arm64)
            host_flag=""
            cc="clang"
            cxx="clang++"
            ar="ar"
            ranlib="ranlib"
            strip_cmd="strip"
            ld_flags=""
            ;;
    esac

    log "Сборка MatIEC для ${target}..."

    local build_dir="${WORK_DIR}/matiec_${target}"
    local output_dir="${OUT_DIR}/${target}"

    rm -rf "$build_dir"
    mkdir -p "$output_dir"

    cp -R "${WORK_DIR}/matiec_src" "$build_dir"

    pushd "$build_dir" >/dev/null

   echo "[DEBUG] autoreconf..."
autoreconf -fi || {
    echo "[ERROR] autoreconf failed"
    return 1
}

echo "[DEBUG] configure..."
CC="$cc" \
CXX="$cxx" \
AR="$ar" \
RANLIB="$ranlib" \
./configure \
    ${host_flag:+$host_flag} \
    CFLAGS="-O2" \
    CXXFLAGS="-O2" \
    LDFLAGS="$ld_flags" || {
        echo "[ERROR] configure failed"
        return 1
    }

echo "[DEBUG] make..."
make -j1 V=1 || {
    echo "[ERROR] make failed"
    return 1
}

echo "[DEBUG] iec2c build completed"

    if [ ! -f "iec2c${ext}" ]; then
        die "MatIEC не создал iec2c${ext} для ${target}"
    fi

    cp "iec2c${ext}" "${output_dir}/iec2c${ext}"

    "$strip_cmd" "${output_dir}/iec2c${ext}"

    popd >/dev/null

    log "MatIEC ${target}: OK"
}

# ==============================================================================
# Сборка TinyCC (tcc)
# ==============================================================================

build_tinycc() {
    local target="$1"

    local cross_prefix=""
    local os_flag=""
    local cpu_flag=""
    local strip_cmd="strip"
    local ext=""

    case "$target" in

        linux-x64)
            cross_prefix=""
            cpu_flag="--cpu=x86_64"
            ;;

        linux-arm64)
            cross_prefix="aarch64-linux-gnu-"
            cpu_flag="--cpu=aarch64"
            strip_cmd="aarch64-linux-gnu-strip"
            ;;

        linux-arm)
            cross_prefix="arm-linux-gnueabihf-"
            cpu_flag="--cpu=arm"
            strip_cmd="arm-linux-gnueabihf-strip"
            ;;

        win32-x64)
            cross_prefix="x86_64-w64-mingw32-"
            os_flag="--os=windows"
            cpu_flag="--cpu=x86_64"
            strip_cmd="x86_64-w64-mingw32-strip"
            ext=".exe"
            ;;

        macos-arm64)
            cross_prefix=""
            os_flag=""
            cpu_flag=""
            strip_cmd="strip"
            ext=""
            ;;
    esac

    log "Сборка TinyCC для ${target}..."

    local build_dir="${WORK_DIR}/tcc_${target}"
    local install_dir="${OUT_DIR}/${target}/tcc_runtime"
    local output_dir="${OUT_DIR}/${target}"

    rm -rf "$build_dir" "$install_dir"

    mkdir -p "$output_dir"

    cp -R "${WORK_DIR}/tinycc_src" "$build_dir"

    pushd "$build_dir" >/dev/null

    if [[ "$target" == "macos-arm64" ]]; then

        export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-11.0}"

        export SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"

        CC=clang \
        AR=ar \
        ./configure \
            --prefix="$install_dir" \
            --extra-cflags="-O2"

    else

        ./configure \
            --prefix="$install_dir" \
            --cross-prefix="$cross_prefix" \
            ${os_flag:+$os_flag} \
            ${cpu_flag:+$cpu_flag} \
            --extra-cflags="-O2"

    fi

    make -j"$(get_jobs)"

    make install

    local tcc_binary=""

    if [ -f "${install_dir}/bin/tcc${ext}" ]; then
        tcc_binary="${install_dir}/bin/tcc${ext}"

    elif [ -f "${install_dir}/tcc${ext}" ]; then
        tcc_binary="${install_dir}/tcc${ext}"

    else
        die "Не найден бинарник tcc${ext} для ${target}"
    fi

    mv "$tcc_binary" "${output_dir}/tcc${ext}"

    "$strip_cmd" "${output_dir}/tcc${ext}"

    popd >/dev/null

    log "TinyCC ${target}: OK"
}

# ==============================================================================
# Проверка бинарников
# ==============================================================================

verify_binary() {
    local target="$1"
    local binary="$2"

    if [ ! -f "$binary" ]; then
        die "Бинарник отсутствует: $binary"
    fi

    log "Проверка: $binary"

    file "$binary"

    case "$target" in

        linux-x64)
            file "$binary" | grep -q "x86-64" ||
                die "Неверная архитектура linux-x64: $binary"
            ;;

        linux-arm64)
            file "$binary" | grep -qi "ARM aarch64" ||
                die "Неверная архитектура linux-arm64: $binary"
            ;;

        linux-arm)
            file "$binary" | grep -qi "ARM" ||
                die "Неверная архитектура linux-arm: $binary"
            ;;

        win32-x64)
            file "$binary" | grep -qi "PE32+" ||
                die "Неверный формат Windows: $binary"
            ;;

        macos-arm64)
            file "$binary" | grep -q "Mach-O 64-bit arm64" ||
                die "Неверная архитектура macos-arm64: $binary"
            ;;
    esac
}

# ==============================================================================
# Проверка платформенных бинарников
# ==============================================================================

verify_target() {
    local target="$1"
    local ext=""

    [[ "$target" == "win32-x64" ]] && ext=".exe"

    verify_binary \
        "$target" \
        "${OUT_DIR}/${target}/iec2c${ext}"

    verify_binary \
        "$target" \
        "${OUT_DIR}/${target}/tcc${ext}"
}

# ==============================================================================
# Основная программа
# ==============================================================================

main() {

    echo "============================================================"
    echo " SoftPLC Toolchain Builder"
    echo "============================================================"

    echo "Целевые платформы: ${TARGETS[*]}"
    echo "Рабочая директория: ${WORK_DIR}"
    echo "Каталог результата: ${OUT_DIR}"

    echo "============================================================"

    echo "[DEBUG] PATH=$PATH"
        echo "[DEBUG] bison path: $(command -v bison)"
        echo "[DEBUG] bison version:"
        bison --version | head -n 1

        echo "[DEBUG] Homebrew bison:"
        "$(brew --prefix bison)/bin/bison" --version | head -n 1
    validate_targets

    check_deps

    local target

    for target in "${TARGETS[@]}"; do
        check_target_deps "$target"
    done

    mkdir -p "$WORK_DIR" "$OUT_DIR"

    clone_sources

    prepare_matiec_lib

    echo ""
    echo "[СБОРКА] Начало кросс-компиляции"
    echo ""

    for target in "${TARGETS[@]}"; do

        echo "------------------------------------------------------------"
        echo "Платформа: ${target}"
        echo "------------------------------------------------------------"

        build_matiec "$target"

        build_tinycc "$target"

        verify_target "$target"

        echo ""
        log "Платформа ${target}: УСПЕШНО"
        echo ""
    done

    echo "============================================================"
    echo " СБОРКА ЗАВЕРШЕНА"
    echo "============================================================"

    for target in "${TARGETS[@]}"; do
        echo ""
        echo "Платформа: ${target}"

        du -sh "${OUT_DIR}/${target}"
    done

    echo ""
    echo "Общая библиотека IEC:"
    du -sh "${OUT_DIR}/matiec"

    echo ""
    echo "Итоговый каталог: ${OUT_DIR}"
    echo "============================================================"

}

main "$@"
