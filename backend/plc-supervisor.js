'use strict';

/**
 * Dead man's switch. Field modules fall back to their safe state when nobody
 * polls them, so communication must run only while the PLC is really scanning.
 */
class PlcSupervisor {
    constructor({ engine, pluginManager, ioManager, timeoutMs = 1000, now = Date.now, log = console }) {
        Object.assign(this, { engine, pluginManager, ioManager, timeoutMs, now, log });
        this.lastSeq = null;
        this.lastScanAt = now();
        this.tripped = false;
        this.queue = Promise.resolve(); // plugin stop/start must not overlap
    }

    _scanSeq() {
        const e = this.engine;
        if (!e.isRunning || e.isPaused || !e.bridge) return null;
        return e.bridge.readDiagnostics().outSeq;
    }

    check() {
        const seq = this._scanSeq();
        const now = this.now();
        const scanned = seq !== null && seq !== this.lastSeq;
        if (scanned) { this.lastSeq = seq; this.lastScanAt = now; }

        if (!this.tripped && now - this.lastScanAt > this.timeoutMs) {
            this.tripped = true;
            this.log.error(`[Watchdog] PLC не выполняет сканы ${this.timeoutMs} мс: опрос модулей остановлен`);
            this._enqueue(() => this.pluginManager.stopAll());
        } else if (this.tripped && scanned) {
            this.tripped = false;
            this.log.warn('[Watchdog] PLC снова выполняет сканы: опрос модулей возобновлён');
            this._enqueue(() => this.pluginManager.startAll());
        } else if (this.tripped && this._hasRunningPlugin()) {
            this._enqueue(() => this.pluginManager.stopAll()); // e.g. enabled from the Web-IDE
        }
        if (!this.tripped) this.pluginManager.heartbeat(this.timeoutMs);
    }

    _hasRunningPlugin() {
        return Array.from(this.pluginManager.plugins.values()).some(p => p.child && !p.stopping);
    }

    _enqueue(action) {
        this.queue = this.queue.then(action).catch(err => this.log.error('[Watchdog]', err.message));
    }

    start(periodMs = 100) {
        this.lastScanAt = this.now();
        this.timer = setInterval(() => {
            try { this.check(); } catch (err) { this.log.error('[Watchdog]', err.message); }
        }, periodMs);
    }

    stop() { clearInterval(this.timer); }
}

module.exports = { PlcSupervisor };
