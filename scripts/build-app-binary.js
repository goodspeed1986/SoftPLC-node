
'use strict';

// Builds a Node.js Single Executable Application (SEA). Application JS is
// bundled and embedded in the executable; only native/runtime resources remain
// as files beside it (Koffi, public assets, plugins, libraries and toolchain).
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const packageJson = JSON.parse(
  fs.readFileSync(path.join(root, 'package.json'), 'utf8')
);
const runtimeDependencies = Object.keys(packageJson.dependencies || {});

const target = process.argv[2];
const version = process.argv[3] || '0.0.0';

if (!target) {
  throw new Error(
    'Usage: node scripts/build-app-binary.js <target> <version>'
  );
}

const supported = new Set([
  'win32-x64',
  'macos-arm64',
  'linux-x64',
  'linux-arm64'
]);

if (!supported.has(target)) {
  throw new Error(`Unsupported application target: ${target}`);
}

const win = target.startsWith('win32-');
const mac = target.startsWith('macos-');

const out = path.join(root, 'dist', `SoftPLC-${target}`);
const work = path.join(root, '.app-build', target);

const exeName = win ? 'SoftPLC.exe' : 'SoftPLC';
const exePath = path.join(out, exeName);

function run(command, args, options = {}) {
  const result = cp.spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    ...options
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(
      `${command} failed with exit code ${result.status}`
    );
  }
}

function copyItem(name) {
  const src = path.join(root, name);

  if (!fs.existsSync(src)) {
    return;
  }

  const dest = path.join(out, name);

  fs.mkdirSync(path.dirname(dest), {
    recursive: true
  });

  fs.cpSync(src, dest, {
    recursive: true
  });
}

fs.rmSync(out, {
  recursive: true,
  force: true
});

fs.rmSync(work, {
  recursive: true,
  force: true
});

fs.mkdirSync(out, {
  recursive: true
});

fs.mkdirSync(work, {
  recursive: true
});

const bundleFile = path.join(work, 'softplc-main.cjs');

// Keep bootstrap declarations inside an IIFE: esbuild may emit its own
// `var __dirname` when source modules reference __dirname. A top-level
// `const __dirname` banner would then cause a SyntaxError in the SEA script.
const banner = [
  '(function softplcSeaBootstrap() {',
  '  const path = process.getBuiltinModule("node:path");',
  '  const Module = process.getBuiltinModule("node:module");',
  '  process.env.SOFTPLC_APP_ROOT ||= path.dirname(process.execPath);',
  '  process.env.SOFTPLC_PACKAGED = "1";',
  '  globalThis.require ||= Module.createRequire(process.execPath);',
  '})();'
].join('\n');

(async () => {
  await esbuild.build({
    entryPoints: [path.join(root, 'server.js')],
    outfile: bundleFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: runtimeDependencies,
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    banner: {
      js: banner
    }
  });

  const seaConfig = path.join(work, 'sea-config.json');
  const blobPath = path.join(work, 'sea-prep.blob');

  fs.writeFileSync(
    seaConfig,
    JSON.stringify({
      main: bundleFile,
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: true
    }, null, 2)
  );

  run(process.execPath, [
    '--experimental-sea-config',
    seaConfig
  ]);

  fs.copyFileSync(process.execPath, exePath);

  const runtimeDir = path.join(out, 'runtime');

  fs.mkdirSync(runtimeDir, {
    recursive: true
  });

  fs.copyFileSync(
    process.execPath,
    path.join(runtimeDir, win ? 'node.exe' : 'node')
  );

  if (!win) {
    fs.chmodSync(
      path.join(runtimeDir, 'node'),
      0o755
    );
  }

  const postjectArgs = [
    '--no-install',
    'postject',
    exePath,
    'NODE_SEA_BLOB',
    blobPath,
    '--sentinel-fuse',
    'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'
  ];

  if (mac) {
    postjectArgs.push(
      '--macho-segment-name',
      'NODE_SEA'
    );
  }

  if (process.platform === 'win32') {
    run('npx.cmd', postjectArgs, {
      shell: true
    });
  } else {
    run('npx', postjectArgs);
  }

  if (mac) {
    run('codesign', [
      '--sign',
      '-',
      '--force',
      '--timestamp=none',
      exePath
    ]);
  }

  if (!win) {
    fs.chmodSync(exePath, 0o755);
  }

  // Copy only runtime resources. JavaScript application modules are embedded.
  for (const name of [
    'public',
    'plugins',
    'toolchain',
    'libraries/standard',
    'licenses',
    'README.md',
    'LICENSE'
  ]) {
    copyItem(name);
  }

  const defaultPluginConfig = path.join(
    out,
    'plugins',
    'modbus',
    'config.json'
  );

  if (!fs.existsSync(defaultPluginConfig)) {
    fs.mkdirSync(path.dirname(defaultPluginConfig), {
      recursive: true
    });

    fs.writeFileSync(
      defaultPluginConfig,
      JSON.stringify({
        enabled: false,
        channels: [],
        mappings: [],
        params: {},
        restart: {}
      }, null, 2) + '\n'
    );
  }

  fs.mkdirSync(path.join(out, 'node_modules'), {
    recursive: true
  });

  for (const moduleName of Object.keys(packageJson.dependencies || {})) {
    const modulePath = path.join(
      root,
      'node_modules',
      moduleName
    );

    if (!fs.existsSync(modulePath)) {
      throw new Error(
        `Runtime module is missing: ${moduleName}`
      );
    }

    fs.cpSync(
      modulePath,
      path.join(out, 'node_modules', moduleName),
      {
        recursive: true
      }
    );
  }

  const startSh = `#!/usr/bin/env sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
export SOFTPLC_APP_ROOT="$ROOT"
exec "$ROOT/SoftPLC" "$@"
`;

  const startBat = `@echo off
setlocal
set "SOFTPLC_APP_ROOT=%~dp0"
"%~dp0SoftPLC.exe" %*
endlocal
`;

  fs.writeFileSync(
    path.join(
      out,
      win ? 'Start-SoftPLC.bat' : 'Start-SoftPLC.sh'
    ),
    win ? startBat : startSh
  );

  if (!win) {
    fs.chmodSync(
      path.join(out, 'Start-SoftPLC.sh'),
      0o755
    );
  }

  fs.writeFileSync(
    path.join(out, 'build-info.json'),
    JSON.stringify({
      product: 'SoftPLC',
      version,
      target,
      nodeVersion: process.version,
      builtAt: new Date().toISOString(),
      packaging: 'Node.js SEA'
    }, null, 2) + '\n'
  );

  console.log(
    `Embedded SoftPLC executable created: ${exePath}`
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
