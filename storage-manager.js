'use strict';

const fs = require('fs');
const path = require('path');
const { ensureDirectories } = require('./platform-manager');

class StorageManager {
    constructor(paths, options = {}) {
        this.paths = paths;
        this.legacyRoot = options.legacyRoot || paths.appRoot;
        ensureDirectories(paths);
    }

    migrateLegacy() {
        const moves = [
            [path.join(this.legacyRoot, 'projects'), this.paths.projects],
            [path.join(this.legacyRoot, 'libraries'), this.paths.libraries],
            [path.join(this.legacyRoot, 'backups'), this.paths.backups],
        ];
        for (const [source, target] of moves) {
            if (path.resolve(source) === path.resolve(target) || !fs.existsSync(source)) continue;
            const entries = fs.readdirSync(source);
            for (const entry of entries) {
                const from = path.join(source, entry);
                const to = path.join(target, entry);
                if (!fs.existsSync(to)) fs.cpSync(from, to, { recursive: true, errorOnExist: false });
            }
        }
        const legacySettings = path.join(this.legacyRoot, 'system-settings.json');
        if (!fs.existsSync(this.paths.settingsFile) && fs.existsSync(legacySettings)) {
            fs.copyFileSync(legacySettings, this.paths.settingsFile);
        }
    }

    readJson(filePath, fallback = {}) {
        try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
        catch (_) { return fallback; }
    }

    writeJson(filePath, value) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const temp = `${filePath}.tmp`;
        fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
        fs.renameSync(temp, filePath);
        return value;
    }
}

module.exports = { StorageManager };
