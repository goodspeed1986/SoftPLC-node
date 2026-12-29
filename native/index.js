'use strict';
const native = require('./build/Release/plc_runtime.node');

class Plc {
    constructor() {
        this._opened = false;
    }

    open(iecPath) {
        native.open(iecPath);
        this._opened = true;
        return this;
    }

    start()  { return native.start(); }
    stop()   { native.stop(); this._opened = false; }
    pause()  { return native.pause(); }
    resume() { native.resume(); }
    isRunning() { return native.isRunning(); }
    rtStatus()  { return native.rtStatus(); }

    readOutputs() { return native.readOutputs(); }
    writeVariables(values) { return native.writeVariables(values); }
    setForce(name, enabled, value) { native.setForce(name, enabled, value); }

    readDiag() { return native.readDiag(); }
    resetDiagnostics() { native.resetDiagnostics(); }
    close() { native.close(); this._opened = false; }
}

module.exports = { Plc, native };