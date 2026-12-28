const { execFileSync } = require('child_process');
const { performance } = require('perf_hooks');
const path = require('path');
const fs = require('fs');
const koffi = require('koffi');
const { bundleStProject, formatCompilerErrors } = require('./bundler');
const { parseVariablesCsv, generateCRuntime, createMemoryBridge } = require('./codegen');
const { RetainManager } = require('./retain');

/**
 * Определяет платформенный ключ тулчейна:
 *   linux-x64 | linux-arm64 | linux-arm | win32-x64
 */
function detectPlatformKey() {
    const arch = process.arch; // x64 | arm64 | arm
    if (process.platform === 'win32') return 'win32-x64';
    if (process.platform === 'darwin') {
        if (arch === 'arm64') return 'macos-arm64';
        return 'macos-x64';
    }
    // Linux and others
    if (arch === 'x64' || arch === 'x86_64') return 'linux-x64';
    if (arch === 'arm64' || arch === 'aarch64') return 'linux-arm64';
    if (arch === 'arm') return 'linux-arm';
    return `linux-${arch}`;
}

/**
 * Ищет бинарники iec2c / tcc в раскладке тулчейна:
 *   toolchain/<platform>/iec2c[.exe]
 *   toolchain/<platform>/tcc[.exe]
 *   toolchain/matiec/lib
 * Также поддерживает плоскую раскладку bin/iec2c + bin/tcc (legacy).
 */
function resolveToolchain(rootDir) {
    const platform = detectPlatformKey();
    const isWin = process.platform === 'win32';
    const iecName = isWin ? 'iec2c.exe' : 'iec2c';
    const tccName = isWin ? 'tcc.exe' : 'tcc';
    const toolchainRoot = process.env.SOFTPLC_TOOLCHAIN_DIR || path.join(rootDir, 'toolchain');
    const candidates = [
        { base: path.join(toolchainRoot, platform), lib: path.join(toolchainRoot, 'matiec', 'lib') },
        { base: path.join(rootDir, 'bin', platform), lib: path.join(rootDir, 'bin', 'matiec', 'lib') },
        { base: path.join(rootDir, 'bin', platform), lib: path.join(rootDir, 'matiec', 'lib') },
        { base: path.join(rootDir, 'bin'), lib: path.join(rootDir, 'matiec', 'lib') },
        { base: path.join(rootDir, 'bin'), lib: path.join(rootDir, 'bin', 'matiec', 'lib') },
    ].map(c => ({
        iec2c: path.join(c.base, iecName), tcc: path.join(c.base, tccName),
        tccRuntime: path.join(c.base, 'tcc_runtime'), matiecLib: c.lib
    }));
    for (const c of candidates) {
        if (fs.existsSync(c.iec2c) && fs.existsSync(c.tcc) && fs.existsSync(c.matiecLib)) {
            return { ...c, platform, found: true };
        }
    }
    return { ...candidates[0], platform, found: false };
}

class SoftPlcEngine {
    constructor(options = {}) {
        this.workDir = options.workDir || path.join(options.rootDir || path.resolve(__dirname, '..'), 'build');
        this.rootDir = options.rootDir || path.resolve(__dirname, '..');

        const tc = resolveToolchain(this.rootDir);
        this.iec2cBin = options.iec2cBin || tc.iec2c;
        this.tccBin = options.tccBin || tc.tcc;
        this.matiecLib = options.matiecLib || tc.matiecLib;
        this.tccRuntime = options.tccRuntime || tc.tccRuntime;
        this.platformKey = tc.platform;

        if (!tc.found) {
            console.warn(
                `[SoftPLC] Тулчейн не найден для платформы ${tc.platform}.\n` +
                `  Ожидается: toolchain/${tc.platform}/iec2c, toolchain/${tc.platform}/tcc, toolchain/matiec/lib\n` +
                `  Соберите:  cd scripts && ./build_toolchain.sh ${tc.platform}`
            );
        } else {
            console.log(`[SoftPLC] Тулчейн: ${tc.platform} → ${path.dirname(this.iec2cBin)}`);
        }

        this.retainManager = new RetainManager(
            options.retainFile || path.join(this.workDir, 'plc_retain.ret'),
            { autosaveIntervalMs: options.retainAutosaveMs || 5000 }
        );

        this.lib = null;
        this.fns = null;
        this.meta = null;
        this.bridge = null;
        this.isRunning = false;
        this.isPaused = false;
        this.onCycleCallback = null;
        this.onOverrunCallback = null;
        this._buildVersion = 0;
        this.libPath = null;
        this._listenerToken = 0;
        this.lastListenerError = null;
        this.onErrorCallback = null;

        fs.mkdirSync(this.workDir, { recursive: true });
    }

    /**
     * Компиляция IEC → C (MatIEC) → shared library (TinyCC).
     * Каждый вызов увеличивает _buildVersion, чтобы online-change
     * мог загрузить новую .so/.dll, не конфликтуя с предыдущей.
     */
    compileProject(projectDir, previousMeta = null) {
        this._buildVersion++;
        const bundlePath = path.join(this.workDir, 'bundle.st');
        const cRuntimePath = path.join(this.workDir, 'plc_runtime.c');
        const globalsCPath = path.join(this.workDir, 'plc_globals.c');
        const ext = process.platform === 'win32' ? 'dll' : 'so';
        const outLibPath = path.join(this.workDir, `plc_logic_v${this._buildVersion}.${ext}`);

        if (!fs.existsSync(this.iec2cBin)) {
            throw new Error(
                `Не найден iec2c: ${this.iec2cBin}\n` +
                `Соберите тулчейн: cd scripts && ./build_toolchain.sh ${this.platformKey}`
            );
        }
        if (!fs.existsSync(this.tccBin)) {
            throw new Error(
                `Не найден tcc: ${this.tccBin}\n` +
                `Соберите тулчейн: cd scripts && ./build_toolchain.sh ${this.platformKey}`
            );
        }

        // Не удаляем workDir целиком: там может находиться загруженная DLL/.so.
        // Выходные библиотеки версионируются, старую удаляем только после stop().
        const compileStarted = performance.now();
        let phaseStarted = compileStarted;
        const phaseTimes = {};
        const elapsed = () => Math.max(0, performance.now() - compileStarted);
        const logFailure = (phase, err) => {
            const totalMs = elapsed();
            console.error(`[Compile] FAILED phase=${phase} total=${totalMs.toFixed(1)} ms`);
            if (phaseTimes.bundle != null) console.error(`[Compile]   bundle=${phaseTimes.bundle.toFixed(1)} ms`);
            if (phaseTimes.matiec != null) console.error(`[Compile]   matiec=${phaseTimes.matiec.toFixed(1)} ms`);
            if (phaseTimes.codegen != null) console.error(`[Compile]   codegen=${phaseTimes.codegen.toFixed(1)} ms`);
            if (phaseTimes.tinycc != null) console.error(`[Compile]   tinycc=${phaseTimes.tinycc.toFixed(1)} ms`);
            console.error(`[Compile]   ${err && err.message ? err.message : String(err)}`);
        };
        console.log(`[Compile] START generation=${this._buildVersion} project=${path.basename(projectDir)}`);

        let bundleInfo;
        try {
            bundleInfo = bundleStProject(projectDir, bundlePath);
            phaseTimes.bundle = performance.now() - phaseStarted;
        } catch (err) {
            phaseTimes.bundle = performance.now() - phaseStarted;
            logFailure('bundle', err);
            throw err;
        }

        if (this.onBlockingBuild) this.onBlockingBuild();
        phaseStarted = performance.now();
        try {
            execFileSync(this.iec2cBin, ['-I', this.matiecLib, bundlePath], {
                timeout: 20000,
                cwd: this.workDir,
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } catch (err) {
            phaseTimes.matiec = performance.now() - phaseStarted;
            const rawStderr = err.stderr ? err.stderr.toString('utf-8') : err.message;
            const wrapped = new Error(`Ошибка компиляции МЭК:\n${formatCompilerErrors(rawStderr, bundleInfo.lineMap)}`);
            logFailure('matiec', wrapped);
            throw wrapped;
        }
        phaseTimes.matiec = performance.now() - phaseStarted;

        phaseStarted = performance.now();
        const csvPath = path.join(this.workDir, 'VARIABLES.csv');
        try {
            const meta = parseVariablesCsv(csvPath, bundleInfo.retainVarNames, bundleInfo.variableDeclarations, bundleInfo.structuredTypes, previousMeta);
            meta.generation = this._buildVersion;
            if (Array.isArray(meta.unsupportedCompositeDeclarations) && meta.unsupportedCompositeDeclarations.length) {
                for (const item of meta.unsupportedCompositeDeclarations) {
                    console.warn(`[Codegen] Composite variable not exported: ${item.path} (${item.type}) — ${item.reason}`);
                }
            }
            generateCRuntime(meta, cRuntimePath, { generation: this._buildVersion });

            fs.writeFileSync(
                globalsCPath,
                '#include "iec_std_lib.h"\nIEC_TIME __CURRENT_TIME = {0, 0};\n',
                'utf-8'
            );
            phaseTimes.codegen = performance.now() - phaseStarted;
            var compiledMeta = meta;
        } catch (err) {
            phaseTimes.codegen = performance.now() - phaseStarted;
            logFailure('codegen', err);
            throw err;
        }

        // TinyCC: -B указывает на tcc_runtime (stddef.h, libtcc1.a)
        const tccArgs = [];
        if (this.tccRuntime && fs.existsSync(this.tccRuntime)) {
            const libTcc = path.join(this.tccRuntime, 'lib', 'tcc');
            if (fs.existsSync(libTcc)) {
                tccArgs.push('-B', libTcc);
            } else {
                tccArgs.push('-B', this.tccRuntime);
            }
            const includeDir = path.join(this.tccRuntime, 'include');
            if (fs.existsSync(includeDir)) {
                tccArgs.push(`-I${includeDir}`);
            }
        }

        tccArgs.push(
            '-shared',
            ...(process.platform === 'win32' ? [] : ['-fPIC']),
            `-I${this.matiecLib}`,
            ...(fs.existsSync(path.join(this.matiecLib, 'C')) ? [`-I${path.join(this.matiecLib, 'C')}`] : []),
            `-I${this.workDir}`,
            cRuntimePath,
            path.join(this.workDir, 'plc_shm.c'),
            path.join(this.workDir, 'plc_variables.c'),
            globalsCPath,
            path.join(this.workDir, 'STD_CONF.c'),
            path.join(this.workDir, 'STD_RESSOURCE.c'),
            ...(process.platform === 'win32' ? [] : ['-lpthread']),
            '-o', outLibPath
        );

        phaseStarted = performance.now();
        try {
            execFileSync(this.tccBin, tccArgs, { timeout: 20000, cwd: this.workDir, stdio: ['ignore', 'pipe', 'pipe'] });
            phaseTimes.tinycc = performance.now() - phaseStarted;
        } catch (err) {
            phaseTimes.tinycc = performance.now() - phaseStarted;
            const rawStderr = err.stderr ? err.stderr.toString('utf-8') : err.message;
            const wrapped = new Error(`Ошибка компиляции C (TinyCC):\n${rawStderr}`);
            logFailure('tinycc', wrapped);
            throw wrapped;
        }

        const totalMs = elapsed();
        const format = ms => `${(ms / 1000).toFixed(3)} s`;
        console.log(`[Compile] OK generation=${this._buildVersion} total=${format(totalMs)} | bundle=${format(phaseTimes.bundle)} | MatIEC=${format(phaseTimes.matiec)} | Codegen=${format(phaseTimes.codegen)} | TinyCC=${format(phaseTimes.tinycc)}`);
        return { outLibPath, meta: compiledMeta };
    }

    _bindLibrary(libPath) {
        const lib = koffi.load(libPath);
        try {
            const fns = {
                plc_start: lib.func('void plc_start(void* ptr, unsigned long start_tick)'),
                plc_pause: lib.func('int plc_pause()'),
                plc_resume: lib.func('void plc_resume()'),
                plc_get_tick: lib.func('unsigned long plc_get_tick()'),
                plc_stop: lib.func('void plc_stop()'),
                plc_is_running: lib.func('int plc_is_running()'),
                plc_rt_status: lib.func('int plc_rt_status()'),
                plc_shm_lock: lib.func('void plc_shm_lock()'),
                plc_shm_unlock: lib.func('void plc_shm_unlock()'),
                plc_shm_get_abi_version: lib.func('uint32_t plc_shm_get_abi_version()'),
                plc_shm_get_header_size: lib.func('uint32_t plc_shm_get_header_size()'),
                plc_shm_get_generation: lib.func('uint32_t plc_shm_get_generation()'),
                plc_shm_validate: lib.func('int plc_shm_validate(void* ptr, uint32_t buffer_size)'),
                plc_shm_get_descriptor_count: lib.func('uint32_t plc_shm_get_descriptor_count()'),
                plc_shm_get_required_size: lib.func('uint32_t plc_shm_get_required_size()')
            };
            return { lib, fns };
        } catch (err) {
            try { lib.unload(); } catch (_) {}
            throw err;
        }
    }

    _cleanCurrentProjectBuildDir() {
        if (!fs.existsSync(this.workDir)) {
            fs.mkdirSync(this.workDir, { recursive: true });
            return;
        }

        for (const entry of fs.readdirSync(this.workDir, { withFileTypes: true })) {
            fs.rmSync(path.join(this.workDir, entry.name), { recursive: true, force: true });
        }
    }

    // The scan thread applies its settings itself, so ask a moment later.
    _reportRealtime(fns) {
        if (process.platform !== 'linux') return;
        setTimeout(() => {
            if (this.fns !== fns) return; // library already replaced or unloaded
            const flags = fns.plc_rt_status();
            const on = bit => (flags & bit ? 'да' : 'НЕТ');
            console.log(`[RT] SCHED_FIFO: ${on(1)}, mlockall: ${on(2)}, mutex с наследованием приоритета: ${on(4)}`);
        }, 200).unref();
    }

    /**
     * Холодный старт ПЛК с автоматическим восстановлением RETAIN-переменных с диска
     */
    start(projectDir) {
        if (this.isRunning || this.lib) {
            throw new Error('SoftPLC уже запущен или находится в процессе остановки');
        }

        const { outLibPath, meta } = this.compileProject(projectDir);
        let lib = null;
        let fns = null;
        let bridge = null;
        try {
            ({ lib, fns } = this._bindLibrary(outLibPath));
            bridge = createMemoryBridge(meta, fns);

            const savedRetain = this.retainManager.load();
            if (Object.keys(savedRetain).length > 0) {
                bridge.restoreRetain(savedRetain);
                console.log('[Retain] Восстановлены энергонезависимые переменные:', savedRetain);
            }

            this.lib = lib;
            this.fns = fns;
            this.meta = meta;
            this.bridge = bridge;
            this.libPath = outLibPath;

            fns.plc_start(bridge.sharedBuf, 0);
            if (!fns.plc_is_running()) {
                throw new Error('Native PLC thread не запустился (plc_is_running=false)');
            }

            this.isRunning = true;
            this.isPaused = false;
            this._reportRealtime(fns);
            this.retainManager.startAutoSave(() => {
                if (!this.bridge) return {};
                return this.bridge.readRetainSnapshot();
            });
            const token = ++this._listenerToken;
            this._startListenerLoop(token, bridge);
        } catch (err) {
            this.isRunning = false;
            this.isPaused = false;
            this.retainManager.stopAutoSave();
            try { if (fns) fns.plc_stop(); } catch (_) {}
            this.bridge = null;
            this.fns = null;
            this.lib = null;
            this.meta = null;
            this.libPath = null;
            try { if (lib) lib.unload(); } catch (_) {}
            throw err;
        }
    }

    /**
     * Online Change с остановкой native scan-потока.
     * Переносит скалярные IEC VAR из VARIABLES.csv по полному IEC-пути и типу.
     * TIME переносится тоже; состояние, не экспортированное в дескрипторы, теряется.
     */
    onlineUpdate(projectDir) {
        if (!this.isRunning) {
            this.start(projectDir);
            return { mode: 'cold_start' };
        }

        // Подготавливаем новую библиотеку до остановки текущего PLC.
        const { outLibPath: newLibPath, meta: newMeta } = this.compileProject(projectDir, this.meta);
        let newLib = null;
        let newFns = null;
        try {
            ({ lib: newLib, fns: newFns } = this._bindLibrary(newLibPath));
        } catch (err) {
            try { if (newLib) newLib.unload(); } catch (_) {}
            throw err;
        }

        const old = {
            lib: this.lib,
            fns: this.fns,
            meta: this.meta,
            bridge: this.bridge,
            libPath: this.libPath
        };
        // Listener читает через старый Bridge. Инвалидируем его до pause/stop/unload,
        // чтобы следующий проход цикла не обратился к уже выгруженной native library.
        // JS callback и чтения Bridge синхронны в одном event loop, поэтому после
        // увеличения token новый проход старого listener не начнётся.
        this._listenerToken++;
        let oldStopped = false;
        let snapshot = null;
        let savedTick = 0;
        let rollbackBinding = null;

        try {
            if (!old.fns || !old.fns.plc_is_running()) {
                throw new Error('Состояние Node.js и native PLC runtime рассинхронизировано');
            }
            if (old.fns.plc_pause() !== 1) {
                throw new Error('Не удалось подтвердить паузу PLC scan-потока за 5 секунд');
            }
            this.isPaused = true;
            savedTick = old.fns.plc_get_tick();
            snapshot = old.bridge.readStateSnapshot();

            old.fns.plc_stop();
            oldStopped = true;
            if (old.fns.plc_is_running()) {
                throw new Error('Старый PLC thread не остановился после plc_stop()');
            }
            old.lib.unload();

            const sameMemoryLayout = old.meta.signature === newMeta.signature;
            const newBridge = createMemoryBridge(
                newMeta,
                newFns,
                sameMemoryLayout ? old.bridge.sab : null
            );
            const migration = newBridge.writeStateSnapshot(snapshot);

            newFns.plc_start(newBridge.sharedBuf, savedTick);
            if (!newFns.plc_is_running()) {
                throw new Error('Новая native PLC thread не запустилась');
            }

            this.lib = newLib;
            this.fns = newFns;
            this.meta = newMeta;
            this.bridge = newBridge;
            this.libPath = newLibPath;
            this.isRunning = true;
            this.isPaused = false;
            const listenerToken = ++this._listenerToken;
            this._startListenerLoop(listenerToken, newBridge);

            return {
                mode: 'state_restored',
                tick: savedTick,
                sameMemoryLayout,
                restoredVariables: migration.restored,
                skippedVariables: migration.skipped,
                stateScope: 'scalar_variables_from_VARIABLES.csv'
            };
        } catch (updateError) {
            // Если старый PLC ещё работает, просто снимаем паузу.
            if (!oldStopped) {
                const oldStillRunning = !!(old.fns && old.fns.plc_is_running());
                if (oldStillRunning) {
                    try { old.fns.plc_resume(); } catch (_) {}
                }
                this.isRunning = oldStillRunning;
                this.isPaused = false;
                if (oldStillRunning && old.bridge) {
                    const listenerToken = ++this._listenerToken;
                    this._startListenerLoop(listenerToken, old.bridge);
                }
                try { newLib.unload(); } catch (_) {}
                throw updateError;
            }

            // После остановки старого потока выполняем rollback из прежней .so.
            try {
                try { newFns.plc_stop(); } catch (_) {}
                try { newLib.unload(); } catch (_) {}

                rollbackBinding = this._bindLibrary(old.libPath);
                const rollbackBridge = createMemoryBridge(old.meta, rollbackBinding.fns, old.bridge.sab);
                rollbackBridge.writeStateSnapshot(snapshot || {});
                rollbackBinding.fns.plc_start(rollbackBridge.sharedBuf, savedTick);
                if (!rollbackBinding.fns.plc_is_running()) {
                    throw new Error('Rollback library загружена, но PLC thread не запустился');
                }

                this.lib = rollbackBinding.lib;
                this.fns = rollbackBinding.fns;
                this.meta = old.meta;
                this.bridge = rollbackBridge;
                this.libPath = old.libPath;
                this.isRunning = true;
                this.isPaused = false;
                const listenerToken = ++this._listenerToken;
                this._startListenerLoop(listenerToken, rollbackBridge);
                throw new Error(`Online Change отменён; старая версия восстановлена. Причина: ${updateError.message}`);
            } catch (rollbackError) {
                if (rollbackError.message && rollbackError.message.startsWith('Online Change отменён;')) {
                    throw rollbackError;
                }
                if (rollbackBinding) {
                    try { rollbackBinding.fns.plc_stop(); } catch (_) {}
                    try { rollbackBinding.lib.unload(); } catch (_) {}
                }
                this.isRunning = false;
                this.isPaused = false;
                this.bridge = null;
                this.fns = null;
                this.lib = null;
                this.meta = null;
                this.libPath = null;
                throw new Error(
                    `Online Change завершился ошибкой: ${updateError.message}. ` +
                    `Rollback также не удался: ${rollbackError.message}`
                );
            }
        }
    }

    writeInputs(obj) {
        if (this.bridge) this.bridge.writeInputs(obj);
    }

    setForce(name, value, enabled = true) {
        if (!this.bridge) throw new Error('PLC не запущен');
        return this.bridge.setForce(name, value, enabled);
    }

    writeVariable(name, value) {
        if (!this.bridge) throw new Error('PLC не запущен');
        return this.bridge.writeVariable(name, value);
    }

    readOutputs(names) {
        return this.bridge ? this.bridge.readOutputs(names) : {};
    }

    getDiagnostics() {
        return this.bridge ? this.bridge.readDiagnostics() : null;
    }

    resetDiagnostics() {
        if (this.bridge) this.bridge.resetDiagnostics();
    }

    async _startListenerLoop(token = this._listenerToken, bridge = this.bridge) {
        try {
            let lastOutSeq = bridge.readDiagnostics().outSeq;
            let lastOverruns = 0;

            while (this.isRunning && token === this._listenerToken) {
                await new Promise(resolve => setTimeout(resolve, 10));
                if (!this.isRunning || token !== this._listenerToken) break;

                const diag = bridge.readDiagnostics();
                if (diag.outSeq === lastOutSeq) continue;
                lastOutSeq = diag.outSeq;

                if (diag.overrunCount > lastOverruns) {
                    lastOverruns = diag.overrunCount;
                    if (this.onOverrunCallback) {
                        try { this.onOverrunCallback(diag); }
                        catch (err) { this._reportListenerError(err, 'onOverrunCallback'); }
                    }
                }

                if (this.onCycleCallback) {
                    try { this.onCycleCallback(bridge.readOutputs(), diag); }
                    catch (err) { this._reportListenerError(err, 'onCycleCallback'); }
                }
            }
        } catch (err) {
            this._reportListenerError(err, 'listener');
        }
    }

    _reportListenerError(err, source) {
        this.lastListenerError = {
            source,
            message: err && err.message ? err.message : String(err),
            timestamp: new Date().toISOString()
        };
        if (this.onErrorCallback) {
            try { this.onErrorCallback(err, source); }
            catch (callbackError) {
                console.error('[SoftPLC] onErrorCallback failed:', callbackError);
            }
        } else {
            console.error(`[SoftPLC] ${source} error:`, err);
        }
    }

    stop() {
        // Сохраняем локальные ссылки: после unload() вызывать native-функции
        // или методы Bridge, замкнувшие эти функции, больше нельзя.
        if (!this.isRunning && !this.lib) return;

        const lib = this.lib;
        const fns = this.fns;
        const bridge = this.bridge;
        let stopError = null;

        // Сначала запрещаем JS listener выполнять новые чтения.
        this.isRunning = false;
        this.isPaused = false;
        this._listenerToken++;
        this.retainManager.stopAutoSave();

        if (fns) {
            let paused = false;
            try {
                paused = fns.plc_pause() === 1;
            } catch (err) {
                stopError = err;
            }

            // Снимок безопасен только после подтверждённой паузы native scan.
            if (paused && bridge) {
                try {
                    const finalRetain = bridge.readRetainSnapshot();
                    this.retainManager.save(finalRetain, true);
                } catch (err) {
                    if (!stopError) stopError = err;
                }
            }

            // Даже если pause/snapshot завершились ошибкой, обязательно
            // просим native thread остановиться и дожидаемся его join внутри C.
            let nativeStopped = false;
            try {
                fns.plc_stop();
                nativeStopped = fns.plc_is_running() === 0;
            } catch (err) {
                if (!stopError) stopError = err;
            }

            // Если Pause не подтвердился, plc_stop() всё равно делает join.
            // После успешного join финальный RETAIN-снимок уже безопасен.
            if (!paused && nativeStopped && bridge) {
                try {
                    const finalRetain = bridge.readRetainSnapshot();
                    this.retainManager.save(finalRetain, true);
                } catch (err) {
                    if (!stopError) stopError = err;
                }
            }
        }

        // Критично: убрать публичные ссылки на Bridge и Koffi-функции ДО unload.
        // Иначе последующий HTTP/WebSocket polling может вызвать plc_shm_lock()
        // по уже освобождённому адресу и уронить Node.js с SIGSEGV.
        this.bridge = null;
        this.fns = null;
        this.lib = null;
        this.meta = null;
        this.libPath = null;

        if (lib) {
            try {
                lib.unload();
            } catch (err) {
                if (!stopError) stopError = err;
            }
        }

        if (stopError) throw stopError;
    }

    pause() {
        if (!this.isRunning || this.isPaused) return;
        if (this.fns && typeof this.fns.plc_pause === 'function') {
            if (this.fns.plc_pause() !== 1) {
                throw new Error('Native PLC не подтвердил Pause за 5 секунд');
            }
        }
        this.isPaused = true;
    }

    resume() {
        if (!this.isRunning || !this.isPaused) return;
        if (this.fns && typeof this.fns.plc_resume === 'function') {
            this.fns.plc_resume();
        }
        this.isPaused = false;
    }
}

module.exports = { SoftPlcEngine, resolveToolchain, detectPlatformKey };