'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function detectPlatform(platform = process.platform, arch = process.arch) {
    const normalizedArch = arch === 'x64' || arch === 'x86_64' ? 'x64'
        : arch === 'arm64' || arch === 'aarch64' ? 'arm64'
        : arch === 'arm' ? 'armv7' : arch;
    if (platform === 'win32') return { os: 'windows', arch: normalizedArch, key: `win32-${normalizedArch}` };
    if (platform === 'darwin') return { os: 'macos', arch: normalizedArch, key: `macos-${normalizedArch}` };
    if (platform === 'linux') return { os: 'linux', arch: normalizedArch, key: `linux-${normalizedArch === 'armv7' ? 'arm' : normalizedArch}` };
    return { os: platform, arch: normalizedArch, key: `${platform}-${normalizedArch}` };
}

function resolveAppRoot(options = {}) {
    if (options.appRoot) return path.resolve(options.appRoot);
    if (process.env.SOFTPLC_APP_ROOT) return path.resolve(process.env.SOFTPLC_APP_ROOT);
    // In development __dirname is the source tree. Packagers set SOFTPLC_APP_ROOT.
    return path.resolve(__dirname, '..');
}

function getPaths(options = {}) {
    const platform = options.platform || detectPlatform();
    const home = options.home || os.homedir();
    const appRoot = resolveAppRoot(options);
    const portable = options.portable !== undefined
        ? Boolean(options.portable)
        : process.env.SOFTPLC_PORTABLE === '1' || fs.existsSync(path.join(appRoot, 'portable.flag'));

    let configRoot, dataRoot, stateRoot, cacheRoot, documentsRoot;
    if (portable) {
        const portableRoot = path.join(appRoot, 'portable-data');
        configRoot = path.join(portableRoot, 'config');
        dataRoot = portableRoot;
        stateRoot = path.join(portableRoot, 'state');
        cacheRoot = path.join(portableRoot, 'cache');
        documentsRoot = portableRoot;
    } else if (platform.os === 'windows') {
        const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        configRoot = path.join(local, 'SoftPLC', 'config');
        dataRoot = path.join(local, 'SoftPLC');
        stateRoot = path.join(local, 'SoftPLC', 'state');
        cacheRoot = path.join(local, 'SoftPLC', 'cache');
        documentsRoot = path.join(process.env.USERPROFILE || home, 'Documents', 'SoftPLC');
    } else if (platform.os === 'macos') {
        const support = path.join(home, 'Library', 'Application Support', 'SoftPLC');
        configRoot = path.join(support, 'config');
        dataRoot = support;
        stateRoot = path.join(home, 'Library', 'Logs', 'SoftPLC');
        cacheRoot = path.join(home, 'Library', 'Caches', 'SoftPLC');
        documentsRoot = path.join(home, 'Documents', 'SoftPLC');
    } else {
        const configHome = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
        const dataHome = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
        const stateHome = process.env.XDG_STATE_HOME || path.join(home, '.local', 'state');
        const cacheHome = process.env.XDG_CACHE_HOME || path.join(home, '.cache');
        configRoot = path.join(configHome, 'softplc');
        dataRoot = path.join(dataHome, 'softplc');
        stateRoot = path.join(stateHome, 'softplc');
        cacheRoot = path.join(cacheHome, 'softplc');
        documentsRoot = path.join(home, 'Documents', 'SoftPLC');
    }

    const projects = process.env.SOFTPLC_PROJECTS_DIR || path.join(documentsRoot, 'Projects');
    const libraries = process.env.SOFTPLC_LIBRARIES_DIR || path.join(documentsRoot, 'Libraries');
    const toolchainRoot = process.env.SOFTPLC_TOOLCHAIN_DIR || path.join(appRoot, 'toolchain');
    const defaultPlugins = path.join(dataRoot, 'Plugins');
    return Object.freeze({
        platform, appRoot, portable, configRoot,
        settingsFile: path.join(configRoot, 'system-settings.json'),
        dataRoot, stateRoot, cacheRoot,
        projects, libraries, userLibraries: path.join(libraries, 'user'),
        standardLibraries: path.join(appRoot, 'libraries', 'standard'),
        builds: path.join(cacheRoot, 'builds'),
        logs: path.join(stateRoot, 'logs'),
        backups: path.join(dataRoot, 'Backups'),
        toolchainRoot,
        public: path.join(appRoot, 'public'),
        plugins: process.env.SOFTPLC_PLUGINS_DIR || defaultPlugins,
        pluginConfigs: path.join(configRoot, 'plugins'),
    });
}

function ensureDirectories(paths) {
    for (const key of ['configRoot', 'dataRoot', 'stateRoot', 'cacheRoot', 'projects', 'libraries', 'userLibraries', 'builds', 'logs', 'backups', 'pluginConfigs']) {
        fs.mkdirSync(paths[key], { recursive: true });
    }
    return paths;
}

module.exports = { detectPlatform, resolveAppRoot, getPaths, ensureDirectories };
