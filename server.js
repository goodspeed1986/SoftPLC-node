'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { buildStructuredTypeSource, scanStructuredTypes } = require('./backend/structured-types');
const net = require('net');
const os = require('os');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');
const AdmZip = require('adm-zip');
const { SoftPlcEngine } = require('./backend');
const { ModbusFieldBus } = require('./backend/modbus');
const { PluginManager } = require('./backend/plugin-manager');
const { IoManager } = require('./backend/io-manager');
const { variableMatchesSubscription } = require('./backend/telemetry-filter');
const { makeTaskInstanceName, resolveTaskDefinitions, buildTaskResourceConfig } = require('./backend/task-config-utils');

const { getPaths, ensureDirectories } = require('./backend/platform-manager');
const { StorageManager } = require('./backend/storage-manager');
const APP_PATHS = getPaths();
ensureDirectories(APP_PATHS);
const storage = new StorageManager(APP_PATHS);
storage.migrateLegacy();
let PORT = Number(process.env.PORT || 3002);
let PROJECTS_DIR = APP_PATHS.projects;
let BUILDS_DIR = APP_PATHS.builds;
let LIBRARIES_DIR = APP_PATHS.libraries;
let telemetryTimer = null;
let backupTimer = null;
let watchdogTimer = null;
const PUBLIC_DIR = APP_PATHS.public;
const SYSTEM_SETTINGS_PATH = APP_PATHS.settingsFile;
function defaultSystemSettings() {
    const tc = require('./backend').resolveToolchain(APP_PATHS.appRoot);
    return { tccPath: tc.tcc, iec2cPath: tc.iec2c, matiecLibPath: tc.matiecLib, theme: 'dark', projectsRoot: APP_PATHS.projects, libraryRoot: APP_PATHS.libraries, logLevel: 'info', logFilePath: path.join(APP_PATHS.logs, 'softplc.log'), httpPort: Number(process.env.PORT || 3002), telemetryIntervalMs: 250, wsWatchdogMs: 15000, backupEnabled: true, backupIntervalMinutes: 60, backupRetention: 24, backupRoot: APP_PATHS.backups, pluginRoot: APP_PATHS.plugins, portableMode: APP_PATHS.portable };
}
function readSystemSettings() {
    const defaults = defaultSystemSettings();
    const saved = storage.readJson(SYSTEM_SETTINGS_PATH, {});
    // Remap legacy in-installation paths to per-user locations after migration.
    const legacy = {
        projectsRoot: path.join(APP_PATHS.appRoot, 'projects'),
        libraryRoot: path.join(APP_PATHS.appRoot, 'libraries'),
        backupRoot: path.join(APP_PATHS.appRoot, 'backups'),
        logFilePath: path.join(APP_PATHS.appRoot, 'logs', 'softplc.log')
    };
    for (const [key, oldPath] of Object.entries(legacy)) {
        if (saved[key] && path.resolve(saved[key]) === path.resolve(oldPath)) saved[key] = defaults[key];
    }
    return { ...defaults, ...saved };
}
function writeSystemSettings(input) {
    const old = readSystemSettings();
    const next = { ...old };
    for (const key of ['tccPath', 'iec2cPath', 'matiecLibPath', 'projectsRoot', 'libraryRoot', 'logFilePath', 'backupRoot', 'pluginRoot']) {
        if (input[key] !== undefined) {
            const value = String(input[key] || '').trim();
            if (!value) throw new Error(`Не задан путь ${key}`);
            next[key] = path.resolve(value);
        }
    }
    if (input.theme !== undefined) next.theme = input.theme === 'light' ? 'light' : 'dark';
    if (input.logLevel !== undefined) {
        const level = String(input.logLevel).toLowerCase();
        if (!['error', 'warn', 'info', 'debug'].includes(level)) throw new Error('Некорректный уровень логирования');
        next.logLevel = level;
    }
    const bounded = (key, min, max, fallback) => {
        if (input[key] === undefined) return;
        const n = Number(input[key]);
        if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Некорректное значение ${key}: ${min}..${max}`);
        next[key] = n;
    };
    bounded('httpPort', 1024, 65535, old.httpPort);
    bounded('telemetryIntervalMs', 100, 5000, old.telemetryIntervalMs);
    bounded('wsWatchdogMs', 3000, 120000, old.wsWatchdogMs);
    bounded('backupIntervalMinutes', 5, 10080, old.backupIntervalMinutes);
    bounded('backupRetention', 1, 500, old.backupRetention);
    if (input.backupEnabled !== undefined) next.backupEnabled = Boolean(input.backupEnabled);
    fs.mkdirSync(path.dirname(next.logFilePath), { recursive: true });
    fs.mkdirSync(next.projectsRoot, { recursive: true });
    fs.mkdirSync(next.libraryRoot, { recursive: true });
    fs.mkdirSync(next.backupRoot, { recursive: true });
    fs.mkdirSync(next.pluginRoot, { recursive: true });
    storage.writeJson(SYSTEM_SETTINGS_PATH, next);
    return next;
}

fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(BUILDS_DIR, { recursive: true });

function listProjects() {
    return fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name)
        .sort();
}

function sanitizeProjectName(raw) {
    return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '');
}

function sanitizePouName(raw, prefix) {
    let cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_]/g, '_');
    if (!cleaned) cleaned = `${prefix}_Item`;
    if (!/^[a-zA-Z_]/.test(cleaned)) cleaned = `${prefix}_${cleaned}`;
    return cleaned;
}

function getProjectSrcDir(projectName) {
    const safe = sanitizeProjectName(projectName);
    if (!safe) throw new Error('Некорректное имя проекта');
    return path.join(PROJECTS_DIR, safe, 'src');
}

function getProjectBuildDir(projectName) {
    const safe = sanitizeProjectName(projectName);
    if (!safe) throw new Error('Некорректное имя проекта');
    return path.join(BUILDS_DIR, safe);
}

function getControllerConfigPath(projectName) {
    const safe = sanitizeProjectName(projectName);
    if (!safe) throw new Error('Некорректное имя проекта');
    return path.join(PROJECTS_DIR, safe, 'controller.json');
}

function readControllerConfig(projectName) {
    const file = getControllerConfigPath(projectName);
    if (!fs.existsSync(file)) return { ip: '' };
    try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        return { ip: typeof data.ip === 'string' ? data.ip : '' };
    } catch (_) {
        return { ip: '' };
    }
}

function writeControllerConfig(projectName, ip) {
    const value = String(ip || '').trim();
    if (value && net.isIP(value) !== 4) {
        throw new Error('IP контроллера должен быть корректным IPv4-адресом');
    }
    const file = getControllerConfigPath(projectName);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ip: value }, null, 2) + '\n', 'utf8');
    return { ip: value };
}

function buildPouTemplate(pouType, pouName, retType = 'REAL') {
    const upper = String(pouType || '').toUpperCase();
    if (upper === 'FUNCTION' || upper === 'FUN') {
        const safeRet = String(retType || 'REAL').toUpperCase();
        return `FUNCTION ${pouName} : ${safeRet}
    VAR_INPUT
        InVal : ${safeRet};
    END_VAR
    VAR
        TempVal : ${safeRet};
    END_VAR
    TempVal := InVal;
    ${pouName} := TempVal;
END_FUNCTION
`;
    }
    if (upper === 'FUNCTION_BLOCK' || upper === 'FB') {
        return `FUNCTION_BLOCK ${pouName}
    VAR_INPUT
        Enable : BOOL;
    END_VAR
    VAR_OUTPUT
        Active : BOOL;
    END_VAR
    VAR
        EdgeTrig : R_TRIG;
        PulseGen : TON;
    END_VAR
    EdgeTrig(CLK := Enable);
    PulseGen(IN := Enable, PT := T#1s);
    Active := Enable;
END_FUNCTION_BLOCK
`;
    }
    return `PROGRAM ${pouName}
    VAR_INPUT
        IN_Start : BOOL;
    END_VAR
    VAR_OUTPUT
        OUT_Run  : BOOL;
    END_VAR
    VAR
        CycleCnt : DINT := 0;
    END_VAR
    CycleCnt := CycleCnt + 1;
    OUT_Run := IN_Start;
END_PROGRAM
`;
}

function ensureDefaultProject() {
    const existing = listProjects();
    if (existing.length > 0) return existing[0];
    const srcDir = getProjectSrcDir('pump_station');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'config.st'), `CONFIGURATION STD_CONF
    RESOURCE STD_RESSOURCE ON PLC
        TASK MainTask(INTERVAL := T#10ms, PRIORITY := 1);
        PROGRAM MainInst WITH MainTask : PRG_MainLogic;
    END_RESOURCE
END_CONFIGURATION
`, 'utf8');
    fs.writeFileSync(path.join(srcDir, 'prg_mainlogic.st'), buildPouTemplate('PROGRAM', 'PRG_MainLogic'), 'utf8');
    return 'pump_station';
}

function stripStComments(content) {
    return String(content || '').replace(/\(\*[\s\S]*?\*\)/g, '').replace(/^\s*\/\/.*$/gm, '');
}

// Server-side project model. CONFIGURATION PROGRAM instances are bindings, not POU declarations.

function getTaskSettingsPath(projectName) {
    return path.join(PROJECTS_DIR, sanitizeProjectName(projectName), 'tasks.json');
}
function readTaskSettings(projectName) {
    const file = getTaskSettingsPath(projectName);
    if (!fs.existsSync(file)) return {};
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { return {}; }
}
function parseTaskInterval(params) {
    const m = String(params || '').match(/\bINTERVAL\s*:=\s*(T#[^,)\s]+)/i);
    if (!m) return 'T#20ms';
    return m[1];
}
function parseTaskPriority(params) {
    const m = String(params || '').match(/\bPRIORITY\s*:=\s*(\d+)/i);
    return m ? Number(m[1]) : 1;
}
function saveTaskConfiguration(projectName, srcDir, payload) {
    const bindings = Array.isArray(payload.bindings) ? payload.bindings : [];
    const structure = scanProjectStructure(srcDir);
    const savedSettings = readTaskSettings(projectName);
    // Ordinary saves merge partial client payloads to protect existing tasks.
    // The task editor opts into exact replacement only after an explicit user deletion.
    const tasks = resolveTaskDefinitions(
        structure.tasks,
        savedSettings.tasks,
        Array.isArray(payload.tasks) ? payload.tasks : [],
        payload.replaceTasks === true
    );
    if (!tasks.length) throw new Error('В проекте должна остаться хотя бы одна TASK');
    const safeTasks = tasks.map(t => {
        const name = sanitizePouName(t.name, 'Task');
        const interval = String(t.interval || parseTaskInterval(t.params)).trim();
        if (!/^T#(?:\d+(?:\.\d+)?)(?:ms|s|m|h)$/i.test(interval)) throw new Error(`Некорректный INTERVAL для ${name}: ${interval}`);
        const priority = Number(t.priority ?? parseTaskPriority(t.params));
        if (!Number.isInteger(priority) || priority < 0 || priority > 31) throw new Error(`Priority задачи ${name} должен быть от 0 до 31`);
        return { ...t, name, interval, priority };
    });
    const taskNames = new Set(safeTasks.map(t => t.name.toLowerCase()));
    if (taskNames.size !== safeTasks.length) throw new Error('Имена TASK должны быть уникальными');
    const programNames = new Set((structure.programs || []).map(p => p.name.toLowerCase()));
    const safeBindings = bindings.map(b => {
        const taskName = String(b.taskName || '').trim();
        const programName = String(b.programName || '').trim();
        if (!taskNames.has(taskName.toLowerCase())) throw new Error(`Неизвестная задача: ${taskName}`);
        if (!programNames.has(programName.toLowerCase())) throw new Error(`PROGRAM не найден: ${programName}`);
        const task = safeTasks.find(x => x.name.toLowerCase() === taskName.toLowerCase());
        const p = structure.programs.find(x => x.name.toLowerCase() === programName.toLowerCase());
        return { taskName: task.name, programName: p.name, instanceName: String(b.instanceName || '').trim() };
    });
    let configFile = fs.readdirSync(srcDir).filter(f => /\.st$/i.test(f)).find(f => {
        const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
        return /\bCONFIGURATION\b/i.test(stripStComments(text)) && /\bRESOURCE\b/i.test(stripStComments(text));
    });
    if (!configFile) throw new Error('Не найден IEC CONFIGURATION/RESOURCE файл');
    const configPath = path.join(srcDir, configFile);
    let text = fs.readFileSync(configPath, 'utf8');
    const built = buildTaskResourceConfig(text, safeTasks, safeBindings);
    text = built.configText;
    const bindingsWithInstances = built.bindings;
    fs.writeFileSync(configPath, text, 'utf8');
    const sidecar = {
        tasks: safeTasks.map(t => ({
            name: t.name, interval: t.interval, priority: t.priority,
            watchdogEnabled: Boolean(t.watchdogEnabled),
            watchdogTime: String(t.watchdogTime || 'T#100ms'),
            watchdogSensitivity: Math.max(1, Number(t.watchdogSensitivity) || 1),
            type: 'Cycle'
        })),
        bindings: bindingsWithInstances
    };
    fs.writeFileSync(getTaskSettingsPath(projectName), JSON.stringify(sidecar, null, 2) + '\n', 'utf8');
    return { ...sidecar, structure: scanProjectStructure(srcDir) };
}

function scanProjectStructure(srcDir) {
    const programs = [];
    const functionBlocks = [];
    const functions = [];
    const globalVariables = [];
    const dataTypes = [];
    const tasks = [];
    const taskBindings = [];

    if (!fs.existsSync(srcDir)) {
        return { programs, functionBlocks, functions, globalVariables, dataTypes, tasks, taskBindings };
    }

    const stFiles = fs.readdirSync(srcDir)
        .filter(f => /\.(st|gvl)$/i.test(f))
        .sort();

    for (const fileName of stFiles) {
        const fullPath = path.join(srcDir, fileName);
        const content = fs.readFileSync(fullPath, 'utf8');
        const clean = stripStComments(content);
        const isConfig = /\bCONFIGURATION\b/i.test(clean) && /\bRESOURCE\b/i.test(clean);
        // config.st is a controller resource/task schedule, never a POU or GVL,
        // even when it contains VAR_GLOBAL declarations or PROGRAM instance bindings.
        const isGvl = !isConfig && (/\.gvl$/i.test(fileName) || /\bVAR_GLOBAL\b/i.test(clean));
        const pouScanText = isConfig ? '' : clean;

        let m;
        const taskRe = /\bTASK\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)/gi;
        while ((m = taskRe.exec(clean)) !== null) {
            if (!tasks.some(x => x.name.toLowerCase() === m[1].toLowerCase())) {
                tasks.push({ name: m[1], params: m[2].trim(), file: fileName });
            }
        }

        if (isConfig) {
            const bindRe = /\bPROGRAM\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+WITH\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*;/gi;
            while ((m = bindRe.exec(clean)) !== null) {
                taskBindings.push({ instanceName: m[1], taskName: m[2], programName: m[3], file: fileName });
            }
            // Do not interpret CONFIGURATION metadata or declarations as POU/GVL objects.
            continue;
        }

        if (isGvl) {
            globalVariables.push({ name: fileName.replace(/\.(st|gvl)$/i, ''), file: fileName });
        }
        dataTypes.push(...scanStructuredTypes(content, fileName));

        const langMatch = content.match(/^\/\/\s*@LANG\s*:\s*(ST|SFC|FBD|IL|LD)\b/i);
        if (langMatch) {
            const jStart = content.indexOf('{');
            const jEnd = content.lastIndexOf('}');
            if (jStart !== -1 && jEnd !== -1) {
                try {
                    const meta = JSON.parse(content.slice(jStart, jEnd + 1));
                    const pName = meta.pouName || fileName.replace(/\.st$/i, '');
                    const pType = String(meta.pouType || 'PROGRAM').toUpperCase();
                    if (pType === 'FUNCTION_BLOCK') functionBlocks.push({ name: pName, file: fileName });
                    else if (pType === 'FUNCTION') functions.push({ name: pName, file: fileName });
                    else if (pType === 'PROGRAM') programs.push({ name: pName, file: fileName });
                    continue;
                } catch (_) { /* fall through to ST declaration scan */ }
            }
        }

        const prgRe = /\bPROGRAM\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi;
        while ((m = prgRe.exec(pouScanText)) !== null) programs.push({ name: m[1], file: fileName });
        const fbRe = /\bFUNCTION_BLOCK\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/gi;
        while ((m = fbRe.exec(pouScanText)) !== null) functionBlocks.push({ name: m[1], file: fileName });
        const fnRe = /\bFUNCTION\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*:/gi;
        while ((m = fnRe.exec(pouScanText)) !== null) functions.push({ name: m[1], file: fileName });
    }

    const unique = list => {
        const seen = new Set();
        return list.filter(item => {
            const key = String(item.name || '').toLowerCase();
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    };

    return {
        programs: unique(programs),
        functionBlocks: unique(functionBlocks),
        functions: unique(functions),
        globalVariables: unique(globalVariables),
        dataTypes: unique(dataTypes),
        tasks: unique(tasks),
        taskBindings
    };
}

function bindProgramToTask(srcDir, taskName, programName) {
    const structure = scanProjectStructure(srcDir);
    const program = String(programName || '').trim();
    const task = sanitizePouName(taskName, 'Task');
    const isFb = structure.functionBlocks.some(x => x.name.toLowerCase() === program.toLowerCase());
    const isFn = structure.functions.some(x => x.name.toLowerCase() === program.toLowerCase());
    if (isFb || isFn) {
        throw new Error(`В МЭК 61131-3 к TASK можно привязывать только PROGRAM. Объект "${program}" является ${isFn ? 'FUNCTION' : 'FUNCTION_BLOCK'}.`);
    }
    if (!structure.programs.some(x => x.name.toLowerCase() === program.toLowerCase())) {
        throw new Error(`Программа "${program}" не найдена в исходниках проекта.`);
    }

    const configPath = path.join(srcDir, 'config.st');
    let cfgText = fs.existsSync(configPath)
        ? fs.readFileSync(configPath, 'utf8')
        : `CONFIGURATION STD_CONF\n    RESOURCE STD_RESSOURCE ON PLC\n        TASK ${task}(INTERVAL := T#20ms, PRIORITY := 2);\n    END_RESOURCE\nEND_CONFIGURATION\n`;

    if (!new RegExp(`\\bTASK\\s+${task}\\b`, 'i').test(stripStComments(cfgText))) {
        const resourceMatch = cfgText.match(/(RESOURCE\s+[a-zA-Z0-9_]+\s+ON\s+[a-zA-Z0-9_]+\s*)/i);
        if (!resourceMatch) throw new Error('В CONFIGURATION не найден RESOURCE для добавления TASK');
        cfgText = cfgText.replace(resourceMatch[0], `${resourceMatch[0]}\n        TASK ${task}(INTERVAL := T#20ms, PRIORITY := 2);\n`);
    }

    const existingNames = new Set((structure.taskBindings || []).map(x => String(x.instanceName || '').toLowerCase()));
    const instName = makeTaskInstanceName(task, program, existingNames);
    const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingBindRe = new RegExp(
        `^[\\t ]*PROGRAM\\s+[a-zA-Z0-9_]+\\s+WITH\\s+${escapeRegExp(task)}\\s*:\\s*${escapeRegExp(program)}\\s*;`,
        'im'
    );
    if (!existingBindRe.test(cfgText)) {
        if (!/END_RESOURCE/i.test(cfgText)) throw new Error('В CONFIGURATION не найден END_RESOURCE для добавления PROGRAM');
        const taskBindLine = `        PROGRAM ${instName} WITH ${task} : ${program};`;
        cfgText = cfgText.replace(/([\t ]*END_RESOURCE)/i, `${taskBindLine}\n$1`);
    }
    fs.writeFileSync(configPath, cfgText, 'utf8');
}

const startupSettings = readSystemSettings();
PROJECTS_DIR = startupSettings.projectsRoot; LIBRARIES_DIR = startupSettings.libraryRoot; PORT = Number(startupSettings.httpPort || PORT);
fs.mkdirSync(PROJECTS_DIR,{recursive:true}); fs.mkdirSync(LIBRARIES_DIR,{recursive:true});
let activeProject = ensureDefaultProject();

const engine = new SoftPlcEngine({
    rootDir: APP_PATHS.appRoot,
    workDir: getProjectBuildDir(activeProject),
    retainFile: path.join(PROJECTS_DIR, activeProject, 'plc_retain.ret')
});
engine.iec2cBin = startupSettings.iec2cPath;
engine.tccBin = startupSettings.tccPath;
engine.matiecLib = startupSettings.matiecLibPath;
engine.forcedVars = new Map();

function applyForcedVarsToBridge() {
    if (!engine.isRunning || !engine.bridge || typeof engine.bridge.setForce !== 'function') return;
    for (const [key, val] of (engine.forcedVars || new Map()).entries()) {
        try { engine.bridge.setForce(key, val, true); }
        catch (err) { console.warn(`[Force] Не удалось восстановить Force для ${key}: ${err.message}`); }
    }
}

const modbus = new ModbusFieldBus(engine, { port: 5020 });
const pluginManager = new PluginManager({
    appRoot: APP_PATHS.appRoot,
    pluginDir: startupSettings.pluginRoot,
    configDir: APP_PATHS.pluginConfigs,
    intraApiPath: path.join(APP_PATHS.appRoot, 'backend', 'intrascada-pluginapi'),
    runtimePath: path.join(APP_PATHS.appRoot, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node')
});
const IO_MAPPINGS_PATH = path.join(APP_PATHS.configRoot, 'io-mappings.json');
let pluginMappings = storage.readJson(IO_MAPPINGS_PATH, { mappings: [] }).mappings || [];
const ioManager = new IoManager({ engine, pluginHost: pluginManager, channels: pluginManager.getChannels(), mappings: pluginMappings });
let pluginStatus = { state: 'not_started', plugins: [] };
pluginManager.on('data', packet => ioManager.handlePluginData(packet.items));
pluginManager.on('channels', channels => ioManager.setChannels(channels));
pluginManager.on('status', status => { pluginStatus = { state: 'managed', plugins: pluginManager.list(), lastChange: status }; console.log('[PluginManager]', status); });
pluginManager.on('log', entry => console.log(`[Plugin:${entry.level || 'info'}:${entry.pluginId || 'host'}]`, entry.message));

function readBodyBuffer(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

async function readJson(req, maxBytes = 16 * 1024 * 1024) {
    const buf = await readBodyBuffer(req);
    if (buf.length > maxBytes) throw new Error(`Request body exceeds ${maxBytes} bytes`);
    return buf.length ? JSON.parse(buf.toString('utf8')) : {};
}

function sendJson(res, status, obj) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
}

function switchProject(projectName, autoStart = true) {
    const safe = sanitizeProjectName(projectName);
    const srcDir = getProjectSrcDir(safe);
    if (!fs.existsSync(srcDir)) throw new Error(`Проект "${safe}" не найден`);
    if (engine.isRunning) engine.stop();
    engine.forcedVars.clear();
    activeProject = safe;
    const { RetainManager } = require('./backend/retain');
    const buildDir = getProjectBuildDir(activeProject);
    fs.mkdirSync(buildDir, { recursive: true });
    engine.workDir = buildDir;
    engine.retainManager = new RetainManager(path.join(PROJECTS_DIR, activeProject, 'plc_retain.ret'), { autosaveIntervalMs: 5000 });
    if (autoStart) {
        try { engine.start(srcDir); return { started: true }; }
        catch (err) { return { started: false, compileError: err.message }; }
    }
    return { started: false };
}

const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
        if (req.method === 'GET' && url.pathname === '/api/projects') {
            return sendJson(res, 200, { activeProject, projects: listProjects() });
        }

        if (req.method === 'GET' && url.pathname === '/api/project/tree-layout') {
            const layoutPath = path.join(PROJECTS_DIR, activeProject, 'tree-layout.json');
            let layout = { folders: {}, assignments: {} };
            try { if (fs.existsSync(layoutPath)) layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8')); } catch (_) {}
            return sendJson(res, 200, { ok: true, layout });
        }
        if (req.method === 'POST' && url.pathname === '/api/project/tree-layout') {
            const body = await readJson(req);
            const allowed = new Set(['prg', 'fb', 'functions', 'gvl', 'tasks', 'plugins']);
            const folders = {}, assignments = {};
            for (const [category, names] of Object.entries(body.folders || {})) {
                if (!allowed.has(category) || !Array.isArray(names)) continue;
                folders[category] = [...new Set(names.map(x => String(x).trim()).filter(x => x && x.length <= 80 && !/[\\/:*?"<>|]/.test(x)))];
            }
            for (const [category, values] of Object.entries(body.assignments || {})) {
                if (!allowed.has(category) || !values || typeof values !== 'object' || Array.isArray(values)) continue;
                assignments[category] = {};
                for (const [itemId, folder] of Object.entries(values)) {
                    const f = String(folder || '');
                    if (folders[category]?.includes(f) && itemId.length <= 256) assignments[category][itemId] = f;
                }
            }
            const layout = { folders, assignments };
            const layoutPath = path.join(PROJECTS_DIR, activeProject, 'tree-layout.json');
            fs.mkdirSync(path.dirname(layoutPath), { recursive: true });
            fs.writeFileSync(layoutPath, JSON.stringify(layout, null, 2), 'utf8');
            return sendJson(res, 200, { ok: true, layout });
        }

        if (req.method === 'GET' && url.pathname === '/api/controller') {
            return sendJson(res, 200, { ok: true, ...readControllerConfig(activeProject) });
        }
        if (req.method === 'POST' && url.pathname === '/api/controller') {
            const { ip } = await readJson(req);
            try { return sendJson(res, 200, { ok: true, ...writeControllerConfig(activeProject, ip) }); }
            catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }

        if (req.method === 'POST' && url.pathname === '/api/projects/create') {
            const { name } = await readJson(req);
            const safe = sanitizeProjectName(name);
            if (!safe) return sendJson(res, 400, { ok: false, error: 'Укажите корректное имя проекта' });
            const projRoot = path.join(PROJECTS_DIR, safe);
            if (fs.existsSync(projRoot)) return sendJson(res, 409, { ok: false, error: `Проект "${safe}" уже существует` });
            const srcDir = path.join(projRoot, 'src');
            fs.mkdirSync(srcDir, { recursive: true });
            fs.writeFileSync(path.join(srcDir, 'config.st'), `CONFIGURATION STD_CONF\n    RESOURCE STD_RESSOURCE ON PLC\n        TASK MainTask(INTERVAL := T#10ms, PRIORITY := 1);\n        PROGRAM MainInst WITH MainTask : PRG_Main;\n    END_RESOURCE\nEND_CONFIGURATION\n`, 'utf8');
            fs.writeFileSync(path.join(srcDir, 'prg_main.st'), buildPouTemplate('PROGRAM', 'PRG_Main'), 'utf8');
            const sw = switchProject(safe, true);
            return sendJson(res, 200, { ok: true, activeProject, projects: listProjects(), ...sw });
        }

        if (req.method === 'POST' && url.pathname === '/api/projects/select') {
            const { name } = await readJson(req);
            const sw = switchProject(name, true);
            return sendJson(res, 200, { ok: true, activeProject, ...sw });
        }

        if (req.method === 'DELETE' && url.pathname === '/api/projects') {
            const target = sanitizeProjectName(url.searchParams.get('name'));
            const all = listProjects();
            if (all.length <= 1) return sendJson(res, 400, { ok: false, error: 'Нельзя удалить единственный проект' });
            const projRoot = path.join(PROJECTS_DIR, target);
            if (fs.existsSync(projRoot)) {
                if (target === activeProject && engine.isRunning) engine.stop();
                fs.rmSync(projRoot, { recursive: true, force: true });
            }
            if (target === activeProject) switchProject(listProjects()[0], true);
            return sendJson(res, 200, { ok: true, activeProject, projects: listProjects() });
        }

        if (req.method === 'GET' && url.pathname === '/api/projects/export') {
            const target = sanitizeProjectName(url.searchParams.get('name') || activeProject);
            const projRoot = path.join(PROJECTS_DIR, target);
            if (!fs.existsSync(projRoot)) { res.writeHead(404); return res.end('Project not found'); }
            const zip = new AdmZip();
            const srcDir = path.join(projRoot, 'src');
            if (fs.existsSync(srcDir)) zip.addLocalFolder(srcDir, 'src');
            const retFile = path.join(projRoot, 'plc_retain.ret');
            if (fs.existsSync(retFile)) zip.addLocalFile(retFile);
            const controllerFile = getControllerConfigPath(target);
            if (fs.existsSync(controllerFile)) zip.addLocalFile(controllerFile);
            const taskSettingsFile = getTaskSettingsPath(target);
            if (fs.existsSync(taskSettingsFile)) zip.addLocalFile(taskSettingsFile);
            zip.addFile('project.json', Buffer.from(JSON.stringify({ name: target, exportedAt: new Date().toISOString(), format: 'softplc-project-v3-iec-multilang' }, null, 2), 'utf8'));
            const zipBuffer = zip.toBuffer();
            res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${target}.zip"`, 'Content-Length': zipBuffer.length });
            return res.end(zipBuffer);
        }

        if (req.method === 'POST' && url.pathname === '/api/projects/import') {
            const rawZip = await readBodyBuffer(req);
            if (!rawZip || rawZip.length === 0) return sendJson(res, 400, { ok: false, error: 'Пустой ZIP-архив' });
            const zip = new AdmZip(rawZip);
            const entries = zip.getEntries();
            let requestedName = sanitizeProjectName(url.searchParams.get('name'));
            if (!requestedName) {
                const manifestEntry = entries.find(e => e.entryName.endsWith('project.json'));
                if (manifestEntry) { try { requestedName = sanitizeProjectName(JSON.parse(manifestEntry.getData().toString('utf8')).name); } catch (_) {} }
            }
            if (!requestedName) requestedName = `imported_${Date.now()}`;
            let finalName = requestedName, counter = 1;
            while (fs.existsSync(path.join(PROJECTS_DIR, finalName))) finalName = `${requestedName}_${counter++}`;
            const projRoot = path.join(PROJECTS_DIR, finalName);
            const srcDir = path.join(projRoot, 'src');
            fs.mkdirSync(srcDir, { recursive: true });
            let stCount = 0;
            for (const entry of entries) {
                if (entry.isDirectory) continue;
                const entryName = entry.entryName.replace(/\\/g, '/');
                if (entryName.split('/').includes('..')) continue;
                const baseName = path.basename(entryName);
                if (/\.(st|gvl)$/i.test(baseName)) {
                    const relInsideSrc = entryName.startsWith('src/') ? entryName.slice(4) : baseName;
                    const destPath = path.resolve(srcDir, relInsideSrc);
                    if (!destPath.startsWith(path.resolve(srcDir) + path.sep)) continue;
                    fs.mkdirSync(path.dirname(destPath), { recursive: true });
                    fs.writeFileSync(destPath, entry.getData());
                    stCount++;
                } else if (baseName === 'plc_retain.ret') {
                    fs.writeFileSync(path.join(projRoot, 'plc_retain.ret'), entry.getData());
                } else if (baseName === 'controller.json') {
                    fs.writeFileSync(path.join(projRoot, 'controller.json'), entry.getData());
                } else if (baseName === 'tasks.json') {
                    fs.writeFileSync(path.join(projRoot, 'tasks.json'), entry.getData());
                }
            }
            if (stCount === 0) { fs.rmSync(projRoot, { recursive: true, force: true }); return sendJson(res, 400, { ok: false, error: 'В ZIP-архиве не найдено ни одного .st или .gvl файла' }); }
            const sw = switchProject(finalName, true);
            return sendJson(res, 200, { ok: true, importedProject: finalName, filesCount: stCount, activeProject, projects: listProjects(), ...sw });
        }

        if (req.method === 'POST' && url.pathname === '/api/type/create') {
            const { name, declarations } = await readJson(req);
            const typeName = String(name || '').trim();
            let source;
            try { source = buildStructuredTypeSource(typeName, declarations); }
            catch (error) { return sendJson(res, 400, { ok: false, error: error.message }); }
            const srcDir = getProjectSrcDir(activeProject);
            fs.mkdirSync(srcDir, { recursive: true });
            const existing = scanProjectStructure(srcDir).dataTypes || [];
            if (existing.some(item => item.name.toLowerCase() === typeName.toLowerCase())) {
                return sendJson(res, 409, { ok: false, error: `Тип ${typeName} уже существует.` });
            }
            const fileName = `TYPE_${typeName}.st`;
            const filePath = path.join(srcDir, fileName);
            if (fs.existsSync(filePath)) return sendJson(res, 409, { ok: false, error: `Файл ${fileName} уже существует.` });
            fs.writeFileSync(filePath, source, 'utf8');
            return sendJson(res, 200, { ok: true, fileName, typeName, structure: scanProjectStructure(srcDir) });
        }

        if (req.method === 'POST' && url.pathname === '/api/gvl/create') {
            const { name } = await readJson(req);
            const rawName = String(name || '').trim().replace(/\.(st|gvl)$/i, '');
            if (!rawName) return sendJson(res, 400, { ok: false, error: 'Укажите имя GVL' });
            const gvlName = sanitizePouName(rawName, 'GVL');
            const fileName = `${gvlName}.gvl`;
            const srcDir = getProjectSrcDir(activeProject);
            fs.mkdirSync(srcDir, { recursive: true });
            const duplicate = fs.readdirSync(srcDir).some(f => f.toLowerCase() === fileName.toLowerCase());
            if (duplicate) return sendJson(res, 409, { ok: false, error: `GVL "${gvlName}" (${fileName}) уже существует` });
            fs.writeFileSync(path.join(srcDir, fileName), `VAR_GLOBAL\n    // Объявите глобальные переменные проекта\n    // Например: gStart : BOOL := FALSE;\nEND_VAR\n`, 'utf8');
            return sendJson(res, 200, { ok: true, fileName, gvlName, structure: scanProjectStructure(srcDir) });
        }

        if (req.method === 'POST' && url.pathname === '/api/pou/create') {
            const { pouType, pouLang, name, returnType, taskName, bindTask } = await readJson(req);
            const upperType = String(pouType || 'PROGRAM').toUpperCase();
            const upperLang = String(pouLang || 'ST').toUpperCase();
            if (!['PROGRAM', 'FUNCTION_BLOCK', 'FUNCTION'].includes(upperType)) return sendJson(res, 400, { ok: false, error: `Неподдерживаемый тип POU: ${upperType}` });
            const prefix = upperType === 'FUNCTION' ? 'F' : (upperType === 'FUNCTION_BLOCK' ? 'FB' : 'PRG');
            const pouName = sanitizePouName(name, prefix);
            const fileName = `${pouName.toLowerCase()}.st`;
            const srcDir = getProjectSrcDir(activeProject);
            fs.mkdirSync(srcDir, { recursive: true });
            const filePath = path.join(srcDir, fileName);
            if (fs.existsSync(filePath)) return sendJson(res, 409, { ok: false, error: `POU "${pouName}" (${fileName}) уже существует` });
            let code = '';
            if (upperLang === 'SFC') {
                code = `// @LANG:SFC\n${JSON.stringify({ pouType: upperType, pouName, steps: [{ id: 'S0', name: 'Step0', initial: true, action: 'OUT_Pump := FALSE; OUT_Valve := FALSE; OUT_Done := FALSE;' }, { id: 'S1', name: 'Step1', initial: false, action: 'OUT_Pump := TRUE; OUT_Valve := FALSE; OUT_Done := FALSE;' }], transitions: [{ from: 'Step0', to: 'Step1', cond: 'IN_Start AND NOT IN_Fault' }, { from: 'Step1', to: 'Step0', cond: 'IN_Stop OR IN_Fault' }] }, null, 2)}\n`;
            } else if (upperLang === 'FBD' || upperLang === 'LD') {
                code = `// @LANG:${upperLang}\n${JSON.stringify({ pouType: upperType, pouName, blocks: [{ op: 'AND', inputs: ['IN_A', 'IN_B'], out: 'OUT_Sig' }, { op: 'ADD', inputs: ['IN_Val1', 'IN_Val2'], out: 'OUT_Res' }] }, null, 2)}\n`;
            } else if (upperLang === 'IL') {
                code = `// @LANG:IL\n${upperType} ${pouName}${upperType === 'FUNCTION' ? ` : ${(returnType || 'REAL').toUpperCase()}` : ''}\nLD IN_Start\nST OUT_Active\nEND_${upperType}\n`;
            } else {
                code = buildPouTemplate(upperType, pouName, returnType);
            }
            fs.writeFileSync(filePath, code, 'utf8');
            if (bindTask && taskName) {
                if (upperType !== 'PROGRAM') { fs.unlinkSync(filePath); return sendJson(res, 400, { ok: false, error: `К TASK можно привязывать только PROGRAM (PRG). Тип ${upperType} не поддерживает прямой запуск по задаче.` }); }
                try { bindProgramToTask(srcDir, taskName, pouName); }
                catch (err) { fs.unlinkSync(filePath); throw err; }
            }
            return sendJson(res, 200, { ok: true, fileName, pouName, pouType: upperType, pouLang: upperLang, structure: scanProjectStructure(srcDir) });
        }


        if (req.method === 'GET' && url.pathname === '/api/tasks') {
            const srcDir = getProjectSrcDir(activeProject);
            const structure = scanProjectStructure(srcDir);
            const saved = readTaskSettings(activeProject);
            const tasks = (structure.tasks || []).map(t => {
                const extra = (saved.tasks || []).find(x => x.name.toLowerCase() === t.name.toLowerCase()) || {};
                return { ...t, interval: extra.interval || parseTaskInterval(t.params), priority: extra.priority ?? parseTaskPriority(t.params),
                    watchdogEnabled: Boolean(extra.watchdogEnabled), watchdogTime: extra.watchdogTime || 'T#100ms',
                    watchdogSensitivity: extra.watchdogSensitivity || 1, type: extra.type || 'Cycle' };
            });
            const bindings = (structure.taskBindings && structure.taskBindings.length) ? structure.taskBindings : (saved.bindings || []);
            return sendJson(res, 200, { ok: true, tasks, bindings, programs: structure.programs || [] });
        }
        if (req.method === 'POST' && url.pathname === '/api/tasks') {
            const body = await readJson(req);
            try {
                const result = saveTaskConfiguration(activeProject, getProjectSrcDir(activeProject), body);
                return sendJson(res, 200, { ok: true, ...result });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }

        if (req.method === 'POST' && url.pathname === '/api/task/bind') {
            const { taskName, programName } = await readJson(req);
            const srcDir = getProjectSrcDir(activeProject);
            bindProgramToTask(srcDir, taskName, programName);
            return sendJson(res, 200, { ok: true, structure: scanProjectStructure(srcDir) });
        }

        if (req.method === 'GET' && url.pathname === '/api/files') {
            const srcDir = getProjectSrcDir(activeProject);
            const files = fs.readdirSync(srcDir).filter(f => /\.(st|gvl)$/i.test(f)).sort().map(name => ({ name, content: fs.readFileSync(path.join(srcDir, name), 'utf8') }));
            return sendJson(res, 200, { project: activeProject, files, structure: scanProjectStructure(srcDir) });
        }

        if (req.method === 'POST' && url.pathname === '/api/files') {
            const { name, content } = await readJson(req);
            const safeName = path.basename(String(name || ''));
            if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(st|gvl)$/i.test(safeName)) return sendJson(res, 400, { ok: false, error: 'Файл должен иметь расширение .st или .gvl' });
            if (typeof content !== 'string') return sendJson(res, 400, { ok: false, error: 'Содержимое файла должно быть текстом' });
            const srcDir = getProjectSrcDir(activeProject);
            fs.writeFileSync(path.join(srcDir, safeName), content, 'utf8');
            return sendJson(res, 200, { ok: true, structure: scanProjectStructure(srcDir) });
        }

        if (req.method === 'DELETE' && url.pathname === '/api/files') {
            const safeName = path.basename(url.searchParams.get('name') || '');
            if (!/\.(st|gvl)$/i.test(safeName)) return sendJson(res, 400, { ok: false, error: 'Некорректное имя файла' });
            const srcDir = getProjectSrcDir(activeProject);
            const target = path.join(srcDir, safeName);
            if (fs.existsSync(target)) fs.unlinkSync(target);
            return sendJson(res, 200, { ok: true, structure: scanProjectStructure(srcDir) });
        }

        if (req.method === 'POST' && url.pathname === '/api/compile') {
            const srcDir = getProjectSrcDir(activeProject);
            const buildDir = getProjectBuildDir(activeProject);
            fs.mkdirSync(buildDir, { recursive: true });
            engine.workDir = buildDir;
            try {
                const resUpdate = engine.onlineUpdate(srcDir);
                applyForcedVarsToBridge();
                return sendJson(res, 200, { ok: true, mode: resUpdate.mode, tick: resUpdate.tick || 0, log: `Проект [${activeProject}] собран в [${path.basename(buildDir)}]. Режим: ${resUpdate.mode} (Tick: ${resUpdate.tick || 0})` });
            } catch (err) { return sendJson(res, 200, { ok: false, error: err.message }); }
        }

        if (req.method === 'POST' && url.pathname === '/api/force') {
            const { name, value, enabled } = await readJson(req);
            const key = String(name || '').trim().toUpperCase();
            if (!key) return sendJson(res, 400, { ok: false, error: 'Не указано имя переменной' });
            try {
                if (enabled) {
                    if (!engine.isRunning) throw new Error('PLC не запущен');
                    engine.setForce(key, value, true);
                    engine.forcedVars.set(key, value);
                } else {
                    if (engine.isRunning && engine.bridge) engine.setForce(key, 0, false);
                    engine.forcedVars.delete(key);
                }
                return sendJson(res, 200, { ok: true });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }

        if (req.method === 'POST' && url.pathname === '/api/write') {
            const { name, value } = await readJson(req);
            const key = String(name || '').trim();
            if (!key) return sendJson(res, 400, { ok: false, error: 'Не указано имя переменной' });
            try { return sendJson(res, 200, { ok: true, result: engine.writeVariable(key, value) }); }
            catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }

        if (req.method === 'GET' && url.pathname === '/api/io-mappings') {
            return sendJson(res, 200, { ok: true, mappings: pluginMappings, status: ioManager.getMappingStatus(), variables: (engine.meta && engine.meta.variableRegistry) || [], channels: pluginManager.refreshCatalog() });
        }
        if (req.method === 'POST' && url.pathname === '/api/io-mappings') {
            const body = await readJson(req);
            if (!Array.isArray(body.mappings)) return sendJson(res, 400, { ok: false, error: 'mappings must be an array' });
            try {
                pluginMappings = body.mappings;
                storage.writeJson(IO_MAPPINGS_PATH, { mappings: pluginMappings });
                ioManager.setMappings(pluginMappings);
                broadcastState();
                return sendJson(res, 200, { ok: true, status: ioManager.getMappingStatus() });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }

        if (req.method === 'POST' && url.pathname === '/api/plant') {
            const patch = await readJson(req);
            Object.assign(modbus.plant, patch);
            return sendJson(res, 200, { ok: true, plant: modbus.plant });
        }

        if (req.method === 'GET' && url.pathname === '/api/plugins') {
            return sendJson(res, 200, { ok: true, pluginRoot: startupSettings.pluginRoot, plugins: pluginManager.list(), channels: pluginManager.refreshCatalog() });
        }
        if (req.method === 'POST' && url.pathname === '/api/plugins/install') {
            try {
                const body = await readJson(req, 210 * 1024 * 1024);
                const installed = await pluginManager.installArchive(body.archiveBase64);
                ioManager.setChannels(pluginManager.refreshCatalog());
                return sendJson(res, 201, { ok: true, plugin: installed, plugins: pluginManager.list(), channels: pluginManager.getChannels() });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }
        const pluginConfigMatch = url.pathname.match(/^\/api\/plugins\/([a-z0-9][a-z0-9._-]{1,63})\/config$/);
        if (pluginConfigMatch && req.method === 'GET') {
            try { return sendJson(res, 200, { ok: true, ...pluginManager.getPluginConfig(pluginConfigMatch[1]) }); }
            catch (err) { return sendJson(res, 404, { ok: false, error: err.message }); }
        }
        if (pluginConfigMatch && req.method === 'POST') {
            try {
                const body = await readJson(req, 5 * 1024 * 1024);
                const config = await pluginManager.savePluginConfig(pluginConfigMatch[1], body);
                ioManager.setChannels(pluginManager.refreshCatalog());
                return sendJson(res, 200, { ok: true, ...config, plugins: pluginManager.list(), channels: pluginManager.getChannels() });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }
        const pluginInstancesMatch = url.pathname.match(/^\/api\/plugins\/([a-z0-9][a-z0-9._-]{1,63})\/instances$/);
        if (pluginInstancesMatch && req.method === 'POST') {
            try {
                const instance = await pluginManager.createInstance(pluginInstancesMatch[1]);
                ioManager.setChannels(pluginManager.refreshCatalog());
                return sendJson(res, 201, { ok: true, instance, plugins: pluginManager.list(), channels: pluginManager.getChannels() });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }
        const pluginActionMatch = url.pathname.match(/^\/api\/plugins\/([a-z0-9][a-z0-9._-]{1,63})\/(enable|disable|restart|uninstall|command)$/);
        if (req.method === 'POST' && pluginActionMatch) {
            const [, pluginId, action] = pluginActionMatch;
            try {
                if (action === 'enable' || action === 'disable') await pluginManager.setEnabled(pluginId, action === 'enable');
                else if (action === 'restart') { await pluginManager.stopPlugin(pluginId); await pluginManager.startPlugin(pluginId); }
                else if (action === 'uninstall') await pluginManager.uninstall(pluginId);
                else { const body = await readJson(req); const sent = pluginManager.sendCommand(pluginId, String(body.command || ''), body.payload || {}, body.requestId); if (!sent) throw new Error('Plugin process is not connected'); }
                ioManager.setChannels(pluginManager.refreshCatalog());
                return sendJson(res, 200, { ok: true, plugins: pluginManager.list(), channels: pluginManager.getChannels() });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }

        if (req.method === 'GET' && url.pathname === '/api/system-settings') {
            return sendJson(res, 200, { ok: true, settings: readSystemSettings() });
        }
        if (req.method === 'GET' && url.pathname === '/api/system-settings/diagnostics') {
            const st = readSystemSettings();
            const check = (p, executable=false) => { try { const stat=fs.statSync(p); return { path:p, exists:true, isDirectory:stat.isDirectory(), executable:!executable || (process.platform==='win32' ? /\.(exe|bat|cmd)$/i.test(p) : fs.accessSync(p, fs.constants.X_OK) === undefined) }; } catch(e) { return { path:p, exists:false, executable:false, error:e.code||e.message }; } };
            return sendJson(res, 200, { ok:true, diagnostics:{ tcc:check(st.tccPath,true), iec2c:check(st.iec2cPath,true), matiecLib:check(st.matiecLibPath), projectsRoot:check(st.projectsRoot), libraryRoot:check(st.libraryRoot), backupRoot:check(st.backupRoot), pluginRoot:check(st.pluginRoot) } });
        }
        if (req.method === 'POST' && url.pathname === '/api/system-settings') {
            try {
                const settings = writeSystemSettings(await readJson(req));
                engine.iec2cBin = settings.iec2cPath;
                engine.tccBin = settings.tccPath;
                engine.matiecLib = settings.matiecLibPath;
                const portChanged = Number(settings.httpPort) !== Number(PORT);
                const projectsRootChanged = path.resolve(settings.projectsRoot) !== path.resolve(PROJECTS_DIR);
                const pluginRootChanged = path.resolve(settings.pluginRoot) !== path.resolve(startupSettings.pluginRoot);
                LIBRARIES_DIR = settings.libraryRoot;
                if (!projectsRootChanged) PROJECTS_DIR = settings.projectsRoot;
                if (!portChanged) PORT = Number(settings.httpPort);
                applySystemIntervals(settings); configureFileLogging(settings);
                const restartRequired = portChanged || projectsRootChanged || pluginRootChanged;
                return sendJson(res, 200, { ok: true, settings, restartRequired, restartReason: restartRequired ? 'Изменение порта, каталогов проектов или плагинов вступит в силу после перезапуска сервера.' : '' });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }
        if (req.method === 'GET' && url.pathname === '/api/library/user') {
            const dir = path.join(LIBRARIES_DIR, 'user'); fs.mkdirSync(dir, { recursive: true });
            const items = fs.readdirSync(dir).filter(x => x.endsWith('.json')).map(file => { try { return JSON.parse(fs.readFileSync(path.join(dir,file),'utf8')); } catch (_) { return null; } }).filter(Boolean);
            return sendJson(res, 200, { ok: true, items });
        }
        if (req.method === 'POST' && url.pathname === '/api/library/user') {
            try {
                const body = await readJson(req), name = sanitizePouName(body.name, 'FB');
                const source = String(body.source || '');
                if (!/^\s*FUNCTION_BLOCK\s+/im.test(source)) throw new Error('Файл должен содержать FUNCTION_BLOCK');
                const dir = path.join(LIBRARIES_DIR, 'user'); fs.mkdirSync(dir, { recursive: true });
                const item = { name, source, updatedAt: new Date().toISOString() };
                fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(item, null, 2) + '\n', 'utf8');
                return sendJson(res, 200, { ok: true, item });
            } catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        }
        if (req.method === 'DELETE' && url.pathname === '/api/library/user') {
            const name = sanitizePouName(url.searchParams.get('name'), 'FB');
            const file = path.join(LIBRARIES_DIR, 'user', name + '.json');
            if (fs.existsSync(file)) fs.unlinkSync(file);
            return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && url.pathname === '/api/system') {
            const { action } = await readJson(req);
            if (action === 'resetMaxScan') engine.resetDiagnostics();
            else if (action === 'saveRetain' && engine.bridge) engine.retainManager.save(engine.bridge.readRetainSnapshot(), true);
            return sendJson(res, 200, { ok: true });
        }

        if (req.method === 'POST' && url.pathname === '/api/runtime') {
            const { action } = await readJson(req);
            const srcDir = getProjectSrcDir(activeProject);
            const buildDir = getProjectBuildDir(activeProject);
            fs.mkdirSync(buildDir, { recursive: true });
            engine.workDir = buildDir;
            if (action === 'pause') {
                if (!engine.isRunning) return sendJson(res, 400, { ok: false, error: 'Рантайм не запущен' });
                if (typeof engine.pause === 'function') engine.pause();
                else if (engine.fns && typeof engine.fns.plc_pause === 'function') { engine.fns.plc_pause(); engine.isPaused = true; }
                else return sendJson(res, 500, { ok: false, error: 'Метод pause() / plc_pause не реализован в движке' });
            } else if (action === 'resume') {
                if (!engine.isRunning) { engine.start(srcDir); engine.isPaused = false; applyForcedVarsToBridge(); }
                else if (typeof engine.resume === 'function') engine.resume();
                else if (engine.fns && typeof engine.fns.plc_resume === 'function') { engine.fns.plc_resume(); engine.isPaused = false; }
                else return sendJson(res, 500, { ok: false, error: 'Метод resume() / plc_resume не реализован в движке' });
            } else if (action === 'restart') {
                if (engine.isRunning && typeof engine.stop === 'function') engine.stop();
                engine.isPaused = false;
                engine.start(srcDir);
                applyForcedVarsToBridge();
            } else if (action === 'stop') {
                if (engine.isRunning && typeof engine.stop === 'function') engine.stop();
                engine.isPaused = false;
            } else return sendJson(res, 400, { ok: false, error: `Неизвестное действие рантайма: ${action}` });

            const runtimeState = { ok: true, action, isRunning: Boolean(engine.isRunning), isPaused: Boolean(engine.isPaused) };
            broadcastState();
            return sendJson(res, 200, runtimeState);
        }

        const requestedPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
        const filePath = path.resolve(PUBLIC_DIR, `.${requestedPath}`);
        if (filePath.startsWith(path.resolve(PUBLIC_DIR) + path.sep) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            res.writeHead(200, { 'Content-Type': filePath.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' });
            return fs.createReadStream(filePath).pipe(res);
        }
        res.writeHead(404);
        res.end('Not Found');
    } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
    }
});

const wss = new WebSocketServer({ server });
wss.on('connection', socket => {
    socket.__softplcSubscription = null;
    socket.__softplcAlive = true;
    socket.on('pong', () => { socket.__softplcAlive = true; });
    socket.on('message', raw => {
        let message;
        try { message = JSON.parse(String(raw)); } catch (_) { return; }
        if (message.type === 'unsubscribe' || message.type === 'unsubscribeVariables') {
            socket.__softplcSubscription = null;
            return;
        }
        if (message.type === 'subscribe' || message.type === 'subscribeVariables') {
            const names = Array.isArray(message.variableNames) ? message.variableNames : [];
            const paths = Array.isArray(message.instancePaths) ? message.instancePaths : [];
            const pouName = String(message.pouName || '').slice(0, 256);
            // A PROGRAM is scheduled through a configured instance name (e.g.
            // MainInst : PRG_Main). Include that root path so FB internals such
            // as MainInst.Timer1.ET can be scoped to the selected POU.
            const configuredInstances = scanProjectStructure(getProjectSrcDir(activeProject)).taskBindings
                .filter(binding => String(binding.programName || '').toLowerCase() === pouName.toLowerCase())
                .map(binding => String(binding.instanceName || '').trim()).filter(Boolean);
            socket.__softplcSubscription = {
                pouName,
                variableNames: names.slice(0, 1000).map(x => String(x).slice(0, 256)),
                instancePaths: paths.slice(0, 256).map(x => String(x).slice(0, 256)),
                programInstances: configuredInstances.slice(0, 256).map(x => String(x).slice(0, 256))
            };
        }
    });
});
let cycleWatcherActive = false;
let lastObservedOutSeq = 0;
let lastCycleLogTime = 0;

let processCpuPrevious = process.cpuUsage();
let processCpuPreviousAt = process.hrtime.bigint();
let processMetricsSnapshot = { processCpuPct: 0, rssBytes: process.memoryUsage().rss, heapUsedBytes: process.memoryUsage().heapUsed };
let processMetricsLastSampleAt = 0;
function sampleProcessMetrics() {
    const now = Date.now();
    // All clients in one telemetry interval receive the same process sample.
    if (now - processMetricsLastSampleAt < 200) return processMetricsSnapshot;
    const currentAt = process.hrtime.bigint();
    const elapsedUs = Number(currentAt - processCpuPreviousAt) / 1000;
    const cpuDelta = process.cpuUsage(processCpuPrevious);
    const cpuUs = cpuDelta.user + cpuDelta.system;
    const cpuCount = Math.max(1, (os.cpus() || []).length);
    const processCpuPct = elapsedUs > 0 ? Math.min(100, (cpuUs / elapsedUs / cpuCount) * 100) : 0;
    const memory = process.memoryUsage();
    processMetricsSnapshot = {
        processCpuPct: Number(processCpuPct.toFixed(1)),
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed
    };
    processCpuPrevious = process.cpuUsage();
    processCpuPreviousAt = currentAt;
    processMetricsLastSampleAt = now;
    return processMetricsSnapshot;
}

function collectRuntimeVariables(freshOutputs) {
    const variables = [];
    const pool = (engine.meta && (engine.meta.allVars || engine.meta.outputs)) || [];
    // A short IEC name is not globally unique: two POUs may both declare `State`.
    // Keep telemetry entries by compiler-provided full path, not by leaf name.
    const seen = new Set();
    for (const field of pool) {
        const name = String(field.name || field.fullPath || '').trim();
        const fullPath = String(field.fullPath || field.path || name).trim();
        const key = fullPath.toUpperCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const forcedKey = name.toUpperCase();
        const forced = engine.forcedVars.has(forcedKey);
        const val = forced ? engine.forcedVars.get(forcedKey)
            : (freshOutputs[fullPath] !== undefined ? freshOutputs[fullPath] : freshOutputs[name]);
        variables.push({
            name, fullPath,
            // codegen's variable registry exposes ownerType/scopeKind; older
            // telemetry looked for pouName/scope/program, which are not emitted.
            pouName: field.pouName || field.ownerType || field.scope || field.program || '',
            ownerType: field.ownerType || '', scopeKind: field.scopeKind || '',
            direction: field.direction || '',
            iecType: field.iecType, varClass: field.varClass,
            isRetain: field.isRetain, offset: field.offset, value: val, forced
        });
    }
    return variables;
}

function makeClientPacket(client, diag, freshOutputs) {
    const subscription = client.__softplcSubscription || null;
    const allVariables = subscription ? collectRuntimeVariables(freshOutputs) : [];
    const variables = subscription ? allVariables.filter(v => variableMatchesSubscription(v, subscription)) : [];
    return JSON.stringify({
        activeProject, isRunning: Boolean(engine.isRunning), isPaused: Boolean(engine.isPaused),
        telemetry: { ...diag, ...sampleProcessMetrics() }, variables, subscription: subscription ? { pouName: subscription.pouName || '' } : null,
        plant: modbus.plant, plugin: pluginStatus, io: ioManager.getSnapshot(), ioMappings: ioManager.getMappingStatus(),
        modbus: { coils: Array.from(modbus.coils.slice(0, 8)), discreteInputs: Array.from(modbus.discreteInputs.slice(0, 8)), holdingRegisters: Array.from(modbus.holdingRegisters.slice(0, 8)) }
    });
}

function handleCycleCompleted(outputs, diag) {
    applyForcedVarsToBridge();
    const freshOutputs = engine.bridge && typeof engine.bridge.readOutputs === 'function' ? engine.bridge.readOutputs() : outputs;
    if (typeof engine.onCycleCallback === 'function') engine.onCycleCallback(freshOutputs, diag);
    ioManager.expireStaleInputs();
    ioManager.publishOutputs(freshOutputs);
    const now = Date.now();
    if (now - lastCycleLogTime >= 500) lastCycleLogTime = now;
    if (wss.clients.size === 0) return;
    for (const client of wss.clients) {
        if (client.readyState === 1) client.send(makeClientPacket(client, diag, freshOutputs));
    }
}

async function watchPlcCycles() {
    if (cycleWatcherActive) return;
    cycleWatcherActive = true;
    while (true) {
        if (!engine.isRunning || !engine.bridge || !engine.bridge.ctrlView) {
            lastObservedOutSeq = 0;
            await new Promise(resolve => setTimeout(resolve, 50));
            continue;
        }
        const ctrlView = engine.bridge.ctrlView;
        const currentSeq = Atomics.load(ctrlView, 0);
        if (currentSeq !== lastObservedOutSeq) {
            lastObservedOutSeq = currentSeq;
            const diag = typeof engine.getDiagnostics === 'function' ? engine.getDiagnostics() : (typeof engine.bridge.readDiagnostics === 'function' ? engine.bridge.readDiagnostics() : null);
            const outputs = typeof engine.readOutputs === 'function' ? engine.readOutputs() : (typeof engine.bridge.readOutputs === 'function' ? engine.bridge.readOutputs() : {});
            handleCycleCompleted(outputs, diag || { tickSeq: currentSeq, lastScanUs: 0, maxScanUs: 0, overrunCount: 0, targetCycleUs: 10000, lastJitterUs: 0, cpuLoadPct: 0 });
            continue;
        }
        const waitRes = Atomics.waitAsync(ctrlView, 0, currentSeq, 25);
        if (waitRes.async) await waitRes.value;
    }
}

function buildWsPacket(client) {
    const diag = (typeof engine.getDiagnostics === 'function' ? engine.getDiagnostics() : null) || { tickSeq: 0, lastScanUs: 0, maxScanUs: 0, overrunCount: 0, targetCycleUs: 10000, lastJitterUs: 0, cpuLoadPct: 0 };
    const freshOutputs = engine.isRunning && engine.bridge && typeof engine.bridge.readOutputs === 'function' ? engine.bridge.readOutputs() : {};
    return makeClientPacket(client, diag, freshOutputs);
}

function broadcastState() {
    if (wss.clients.size === 0) return;
    for (const client of wss.clients) if (client.readyState === 1) client.send(buildWsPacket(client));
}

function applySystemIntervals(settings = readSystemSettings()) {
    if (telemetryTimer) clearInterval(telemetryTimer);
    telemetryTimer = setInterval(() => broadcastState(), Math.max(100, Number(settings.telemetryIntervalMs) || 250));
    if (watchdogTimer) clearInterval(watchdogTimer);
    watchdogTimer = setInterval(() => {
        for (const client of wss.clients) {
            if (client.__softplcAlive === false) { client.terminate(); continue; }
            client.__softplcAlive = false;
            try { client.ping(); } catch (_) { client.terminate(); }
        }
    }, Math.max(3000, Number(settings.wsWatchdogMs) || 15000));
    if (backupTimer) clearInterval(backupTimer);
    if (settings.backupEnabled) backupTimer = setInterval(() => {
        try {
            const zip = new AdmZip();
            const projectDir = path.join(PROJECTS_DIR, activeProject);
            if (!fs.existsSync(projectDir)) return;
            zip.addLocalFolder(projectDir, activeProject);
            const stamp = new Date().toISOString().replace(/[:.]/g, '-');
            const target = path.join(settings.backupRoot || APP_PATHS.backups, `${activeProject}-${stamp}.zip`);
            fs.mkdirSync(path.dirname(target), {recursive:true}); zip.writeZip(target);
            const files = fs.readdirSync(settings.backupRoot).filter(x => x.startsWith(activeProject+'-') && x.endsWith('.zip')).sort().reverse();
            for (const old of files.slice(Number(settings.backupRetention)||24)) fs.unlinkSync(path.join(settings.backupRoot, old));
        } catch (e) { console.warn('[Backup] Не удалось создать резервную копию:', e.message); }
    }, Math.max(5, Number(settings.backupIntervalMinutes)||60) * 60000);
}

let activeFileLogSettings = null;
let fileLoggerInstalled = false;
function configureFileLogging(settings = readSystemSettings()) {
    activeFileLogSettings = settings;
    if (fileLoggerInstalled) return;
    fileLoggerInstalled = true;
    const levels = { error:0, warn:1, info:2, debug:3 };
    for (const method of ['error','warn','log','info','debug']) {
        const original = console[method].bind(console);
        console[method] = (...args) => {
            const level = method === 'log' ? 'info' : method;
            const cfg = activeFileLogSettings || settings;
            if ((levels[level] ?? 2) <= (levels[cfg.logLevel] ?? 2)) {
                try { fs.mkdirSync(path.dirname(cfg.logFilePath), {recursive:true}); fs.appendFileSync(cfg.logFilePath, `[${new Date().toISOString()}] [${level.toUpperCase()}] ${args.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}\n`); } catch (_) {}
            }
            original(...args);
        };
    }
}

(async () => {
    try {
        const buildDir = getProjectBuildDir(activeProject);
        fs.mkdirSync(buildDir, { recursive: true });
        engine.workDir = buildDir;
        engine.start(getProjectSrcDir(activeProject));
    } catch (err) {
        console.warn(`[SoftPLC] Стартовый проект "${activeProject}" ожидает компиляции в Web-IDE:`, err.message);
    }
    modbus.start();
    try { await pluginManager.startAll(); ioManager.setChannels(pluginManager.refreshCatalog()); pluginStatus = { state: 'managed', plugins: pluginManager.list() }; }
    catch (err) { pluginStatus = { state: 'start_error', message: err.message }; console.error('[PluginManager] Start failed:', err); }
    watchPlcCycles();
    const settings = readSystemSettings(); configureFileLogging(settings); applySystemIntervals(settings);
    server.listen(Number(settings.httpPort || PORT), () => {
        const address = server.address();
        const actualPort = address && typeof address === 'object' ? address.port : Number(settings.httpPort || PORT);
        const url = `http://localhost:${actualPort}`;
        console.log(`[Web-IDE v1.7 IEC Multi-Lang (ST/SFC/FBD/IL/LD)] Открыто: ${url}`);
        if (process.env.SOFTPLC_PACKAGED === '1' && process.env.SOFTPLC_NO_BROWSER !== '1') {
            let command, args;
            if (process.platform === 'win32') { command = 'cmd.exe'; args = ['/c', 'start', '', url]; }
            else if (process.platform === 'darwin') { command = 'open'; args = [url]; }
            else { command = 'xdg-open'; args = [url]; }
            execFile(command, args, { windowsHide: true }, () => {});
        }
    });
})();

async function shutdown(signal) {
    console.log(`[SoftPLC] ${signal}: shutting down services...`);
    try { await pluginManager.stopAll(); } catch (err) { console.error('[PluginManager] Stop failed:', err.message); }
    try { if (engine.isRunning) engine.stop(); } catch (err) { console.error('[SoftPLC] Stop failed:', err.message); }
    try { modbus.stop(); } catch (_) {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
