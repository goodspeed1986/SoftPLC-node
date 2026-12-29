const { execFileSync } = require('child_process');
const { performance } = require('perf_hooks');
const path = require('path');
const fs = require('fs');
const { bundleStProject, formatCompilerErrors } = require('./bundler');
const { parseVariablesCsv, generateCRuntime } = require('./codegen');
const { RetainManager } = require('./retain');
const { Plc } = require('../native');
const { resolveVariable } = require('./var-names');

/**
 * Определяет платформенный ключ тулчейна:
 *   linux-x64 | linux-arm64 | linux-arm | win32-x64 | macos-x64 | macos-arm64
 */
function detectPlatformKey() {
    const arch = process.arch;
    if (process.platform === 'win32') return 'win32-x64';
    if (process.platform === 'darwin') {
        if (arch === 'arm64') return 'macos-arm64';
        return 'macos-x64';
    }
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
        iec2c: path.join(c.base, iecName),
        tcc: path.join(c.base, tccName),
        tccRuntime: path.join(c.base, 'tcc_runtime'),
        matiecLib: c.lib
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

        this.plc = null;
        this.meta = null;
        this.isRunning = false;
        this.isPaused = false;
        this.onCycleCallback = null;
        this.onOverrunCallback = null;
        this._buildVersion = 0;
        this.libPath = null;
        this._listenerToken = 0;
        this.lastListenerError = null;
        this.onErrorCallback = null;
        this.onBlockingBuild = null;

        fs.mkdirSync(this.workDir, { recursive: true });
    }

    /**
     * Компиляция IEC → C (MatIEC) → shared library (TinyCC).
     * TCC собирает только IEC-код и descriptor table; runtime, seqlock,
     * command ring, force table и scan-поток живут в native N-API модуле.
     */
    compileProject(projectDir, previousMeta = null) {
        this._buildVersion++;
        const bundlePath = path.join(this.workDir, 'bundle.st');
        const variablesCPath = path.join(this.workDir, 'plc_variables.c');
        const globalsCPath = path.join(this.workDir, 'plc_globals.c');
        const ext = process.platform === 'win32' ? 'dll'
            : (process.platform === 'darwin' ? 'dylib' : 'so');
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
        let compiledMeta;
        try {
            const meta = parseVariablesCsv(
                csvPath,
                bundleInfo.retainVarNames,
                bundleInfo.variableDeclarations,
                bundleInfo.structuredTypes,
                previousMeta
            );
            meta.generation = this._buildVersion;
            if (Array.isArray(meta.unsupportedCompositeDeclarations) && meta.unsupportedCompositeDeclarations.length) {
                for (const item of meta.unsupportedCompositeDeclarations) {
                    console.warn(`[Codegen] Composite variable not exported: ${item.path} (${item.type}) — ${item.reason}`);
                }
            }
            generateCRuntime(meta, variablesCPath, { generation: this._buildVersion });

            fs.writeFileSync(
                globalsCPath,
                '#include "iec_std_lib.h"\nIEC_TIME __CURRENT_TIME = {0, 0};\n',
                'utf-8'
            );
            phaseTimes.codegen = performance.now() - phaseStarted;
            compiledMeta = meta;
        } catch (err) {
            phaseTimes.codegen = performance.now() - phaseStarted;
            logFailure('codegen', err);
            throw err;
        }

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

        const nativeDir = path.join(this.rootDir, 'native');

        tccArgs.push(
            '-shared',
            ...(process.platform === 'win32' ? [] : ['-fPIC']),
            '-fvisibility=default',
            `-I${this.matiecLib}`,
            ...(fs.existsSync(path.join(this.matiecLib, 'C')) ? [`-I${path.join(this.matiecLib, 'C')}`] : []),
            `-I${this.workDir}`,
            `-I${nativeDir}`,
            variablesCPath,
            globalsCPath,
            path.join(this.workDir, 'STD_CONF.c'),
            path.join(this.workDir, 'STD_RESSOURCE.c'),
            '-o', outLibPath
        );

        phaseStarted = performance.now();
        try {
            execFileSync(this.tccBin, tccArgs, {
                timeout: 20000,
                cwd: this.workDir,
                stdio: ['ignore', 'pipe', 'pipe']
            });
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
        console.log(
            `[Compile] OK generation=${this._buildVersion} total=${format(totalMs)} | ` +
            `bundle=${format(phaseTimes.bundle)} | MatIEC=${format(phaseTimes.matiec)} | ` +
            `Codegen=${format(phaseTimes.codegen)} | TinyCC=${format(phaseTimes.tinycc)}`
        );
        return { outLibPath, meta: compiledMeta };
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

    _reportRealtime(plc) {
        if (process.platform === 'win32') return;
        setTimeout(() => {
            if (this.plc !== plc) return;
            const flags = plc.rtStatus();
            const on = bit => (flags & bit ? 'да' : 'НЕТ');
            console.log(
                `[RT] SCHED_FIFO: ${on(1)}, stack mlock: ${on(2)}, ` +
                `code mlock: ${on(8)}, SHM mlock: ${on(16)}, program mlock: ${on(32)}`
            );
        }, 200).unref();
    }

    _collectRetainValues(plc, meta) {
        const all = plc.readOutputs();
        const retain = {};
        for (const entry of meta.variableRegistry) {
            if (!entry.isRetain) continue;
            const v = all[entry.fullPath] ?? all[entry.name];
            if (v !== undefined) retain[entry.name] = v;
        }
        return retain;
    }

    _restoreState(newPlc, newMeta, oldMeta, snapshot) {
        if (!snapshot) return { restored: 0, skipped: 0 };
        const oldByPath = new Map();
        for (const e of oldMeta.variableRegistry) {
            oldByPath.set(e.fullPath, e);
        }
        const toWrite = {};
        let restored = 0;
        let skipped = 0;
        for (const e of newMeta.variableRegistry) {
            const old = oldByPath.get(e.fullPath);
            if (!old || old.iecType !== e.iecType || e.readOnly) {
                skipped++;
                continue;
            }
            const value = snapshot[old.fullPath] ?? snapshot[old.name];
            if (value === undefined) {
                skipped++;
                continue;
            }
            toWrite[e.fullPath] = value;
            restored++;
        }
        if (Object.keys(toWrite).length > 0) {
            newPlc.writeVariables(toWrite);
        }
        return { restored, skipped };
    }

    start(projectDir) {
        if (this.isRunning || this.plc) {
            throw new Error('SoftPLC уже запущен или находится в процессе остановки');
        }

        const { outLibPath, meta } = this.compileProject(projectDir);
        const plc = new Plc();
        try {
            plc.open(outLibPath);

            const savedRetain = this.retainManager.load();
            const retainedValues = {};
            for (const entry of meta.variableRegistry) {
                if (!entry.isRetain) continue;
                const v = savedRetain[entry.name] ?? savedRetain[entry.fullPath];
                if (v !== undefined) retainedValues[entry.fullPath] = v;
            }
            if (Object.keys(retainedValues).length > 0) {
                plc.writeVariables(retainedValues);
                console.log('[Retain] Восстановлены энергонезависимые переменные:', retainedValues);
            }

            plc.start();
            if (!plc.isRunning()) {
                throw new Error('Native PLC thread не запустился (plc_is_running=false)');
            }

            this.plc = plc;
            this.meta = meta;
            this.libPath = outLibPath;
            this.isRunning = true;
            this.isPaused = false;

            this._reportRealtime(plc);

            this.retainManager.startAutoSave(() => {
                if (!this.plc || !this.meta) return {};
                return this._collectRetainValues(this.plc, this.meta);
            });

            const token = ++this._listenerToken;
            this._startListenerLoop(token, plc);
        } catch (err) {
            this.isRunning = false;
            this.isPaused = false;
            this.retainManager.stopAutoSave();
            try { plc.stop(); } catch (_) {}
            try { plc.close(); } catch (_) {}
            this.plc = null;
            this.meta = null;
            this.libPath = null;
            throw err;
        }
    }

    /**
     * Online Change с остановкой native scan-потока.
     * Пересоздаёт shm под новую раскладку, переносит скалярные IEC VAR по
     * fullPath + iecType через writeVariables до start().
     */
    onlineUpdate(projectDir) {
        if (!this.isRunning) {
            this.start(projectDir);
            return { mode: 'cold_start' };
        }

        const { outLibPath: newLibPath, meta: newMeta } = this.compileProject(projectDir, this.meta);

        this._listenerToken++;
        const oldPlc = this.plc;
        const oldMeta = this.meta;
        const oldLibPath = this.libPath;
        let snapshot = null;
        let oldStopped = false;
        let newPlc = null;

        try {
            if (!oldPlc || !oldPlc.isRunning()) {
                throw new Error('Состояние Node.js и native PLC runtime рассинхронизировано');
            }
            if (oldPlc.pause() !== 1) {
                throw new Error('Не удалось подтвердить паузу PLC scan-потока за 5 секунд');
            }
            this.isPaused = true;
            snapshot = oldPlc.readOutputs();

            oldPlc.stop();
            oldStopped = true;
            oldPlc.close();

            newPlc = new Plc();
            newPlc.open(newLibPath);

            const migration = this._restoreState(newPlc, newMeta, oldMeta, snapshot);

            newPlc.start();
            if (!newPlc.isRunning()) {
                throw new Error('Новая native PLC thread не запустилась');
            }

            this.plc = newPlc;
            this.meta = newMeta;
            this.libPath = newLibPath;
            this.isRunning = true;
            this.isPaused = false;

            const listenerToken = ++this._listenerToken;
            this._startListenerLoop(listenerToken, newPlc);

            return {
                mode: 'state_restored',
                restoredVariables: migration.restored,
                skippedVariables: migration.skipped,
                stateScope: 'scalar_variables_from_VARIABLES.csv'
            };
        } catch (updateError) {
            if (!oldStopped) {
                try { oldPlc.resume(); } catch (_) {}
                this.isRunning = true;
                this.isPaused = false;
                const listenerToken = ++this._listenerToken;
                this._startListenerLoop(listenerToken, oldPlc);
                if (newPlc) {
                    try { newPlc.stop(); } catch (_) {}
                    try { newPlc.close(); } catch (_) {}
                }
                throw updateError;
            }

            try {
                if (newPlc) {
                    try { newPlc.stop(); } catch (_) {}
                    try { newPlc.close(); } catch (_) {}
                }
                const rollbackPlc = new Plc();
                rollbackPlc.open(oldLibPath);
                this._restoreState(rollbackPlc, oldMeta, oldMeta, snapshot);
                rollbackPlc.start();
                if (!rollbackPlc.isRunning()) {
                    throw new Error('Rollback library загружена, но PLC thread не запустился');
                }

                this.plc = rollbackPlc;
                this.meta = oldMeta;
                this.libPath = oldLibPath;
                this.isRunning = true;
                this.isPaused = false;
                const listenerToken = ++this._listenerToken;
                this._startListenerLoop(listenerToken, rollbackPlc);
                throw new Error(`Online Change отменён; старая версия восстановлена. Причина: ${updateError.message}`);
            } catch (rollbackError) {
                if (rollbackError.message && rollbackError.message.startsWith('Online Change отменён;')) {
                    throw rollbackError;
                }
                this.isRunning = false;
                this.isPaused = false;
                this.plc = null;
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
        if (!this.plc) return;
        const values = {};
        for (const [name, value] of Object.entries(obj || {})) {
            const variable = resolveVariable(this.meta, name);
            if (variable) values[variable.fullPath] = value;
        }
        this.plc.writeVariables(values);
    }

    _requireVariable(name) {
        if (!this.plc) throw new Error('PLC не запущен');
        const variable = resolveVariable(this.meta, name);
        if (!variable) throw new Error(`Переменная не найдена: ${name}`);
        if (variable.isTime) throw new Error('Запись и Force для TIME не поддерживаются');
        return variable;
    }

    setForce(name, value, enabled = true) {
        const variable = this._requireVariable(name);
        this.plc.setForce(variable.fullPath, enabled, value);
    }

    writeVariable(name, value) {
        const variable = this._requireVariable(name);
        if (this.plc.writeVariables({ [variable.fullPath]: value }) !== 1) {
            throw new Error('Команда записи не принята: очередь переполнена');
        }
    }

    readOutputs(names) {
        return this.plc ? this.plc.readOutputs(names) : {};
    }

    getDiagnostics() {
        return this.plc ? this.plc.readDiag() : null;
    }

    resetDiagnostics() {
        if (this.plc && typeof this.plc.resetDiagnostics === 'function') {
            this.plc.resetDiagnostics();
        }
    }

    async _startListenerLoop(token = this._listenerToken, plc = this.plc) {
        try {
            let lastHeartbeat = plc.readDiag().heartbeat;
            let lastOverruns = 0;

            while (this.isRunning && token === this._listenerToken) {
                await new Promise(resolve => setTimeout(resolve, 10));
                if (!this.isRunning || token !== this._listenerToken) break;

                const diag = plc.readDiag();
                if (diag.heartbeat === lastHeartbeat) continue;
                lastHeartbeat = diag.heartbeat;

                if (diag.overrunCount > lastOverruns) {
                    lastOverruns = diag.overrunCount;
                    if (this.onOverrunCallback) {
                        try { this.onOverrunCallback(diag); }
                        catch (err) { this._reportListenerError(err, 'onOverrunCallback'); }
                    }
                }

                if (this.onCycleCallback) {
                    try { this.onCycleCallback(plc.readOutputs(), diag); }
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
        if (!this.isRunning && !this.plc) return;

        const plc = this.plc;
        const meta = this.meta;
        let stopError = null;

        this.isRunning = false;
        this.isPaused = false;
        this._listenerToken++;
        this.retainManager.stopAutoSave();

        if (plc) {
            let paused = false;
            try {
                paused = plc.pause() === 1;
            } catch (err) {
                stopError = err;
            }

            if (paused && meta) {
                try {
                    const retain = this._collectRetainValues(plc, meta);
                    this.retainManager.save(retain, true);
                } catch (err) {
                    if (!stopError) stopError = err;
                }
            }

            try { plc.stop(); } catch (err) { if (!stopError) stopError = err; }
            try { plc.close(); } catch (err) { if (!stopError) stopError = err; }
        }

        this.plc = null;
        this.meta = null;
        this.libPath = null;

        if (stopError) throw stopError;
    }

    pause() {
        if (!this.isRunning || this.isPaused) return;
        if (this.plc && this.plc.pause() !== 1) {
            throw new Error('Native PLC не подтвердил Pause за 5 секунд');
        }
        this.isPaused = true;
    }

    resume() {
        if (!this.isRunning || !this.isPaused) return;
        if (this.plc) this.plc.resume();
        this.isPaused = false;
    }
}

module.exports = { SoftPlcEngine, resolveToolchain, detectPlatformKey };