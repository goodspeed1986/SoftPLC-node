'use strict';

// Downloads the prebuilt MatIEC release published by Autonomy-Logic.
// The release asset is selected by platform token; MATIEC_ASSET_URL can be
// supplied explicitly if upstream changes its naming convention.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const AdmZip = require('adm-zip');

const target = process.argv[2];
const root = path.resolve(__dirname, '..');
const work = path.join(root, '.toolchain-build', target || 'unknown', 'matiec-release');
const out = path.join(root, 'toolchain');
const repo = process.env.MATIEC_REPOSITORY || 'Autonomy-Logic/matiec';
const releaseTag = process.env.MATIEC_RELEASE_TAG || '';
const api = process.env.MATIEC_RELEASE_API || `https://api.github.com/repos/${repo}/releases/${releaseTag ? `tags/${encodeURIComponent(releaseTag)}` : 'latest'}`;

const aliases = {
  'win32-x64': ['win32-x64', 'windows-x64', 'windows-amd64', 'windows-x86_64', 'win-x64', 'win64', 'x86_64-w64-mingw32'],
  'macos-arm64': ['macos-arm64', 'macos-aarch64', 'darwin-arm64', 'osx-arm64', 'apple-silicon', 'aarch64-apple-darwin'],
  'linux-x64': ['linux-x64', 'linux-amd64', 'linux-x86_64', 'x86_64-linux', 'x86_64-unknown-linux'],
  'linux-arm64': ['linux-arm64', 'linux-aarch64', 'aarch64-linux', 'aarch64-unknown-linux', 'linux-aarch64-unknown-linux-gnu'],
  'linux-arm': ['linux-armv7', 'linux-armhf', 'linux-arm', 'armv7l-linux', 'arm-linux-gnueabihf']
};

function fail(message) { console.error(`[MatIEC release] ${message}`); process.exit(1); }
function matchesAsset(name, targetKey) {
  const lower = name.toLowerCase();
  const tokens = aliases[targetKey] || [];
  if (targetKey === 'linux-arm' && /(arm64|aarch64)/i.test(lower)) return false;
  const hasPlatform = tokens.some(token => lower.includes(token));
  const archiveOrBinary = /\.(zip|tar\.gz|tgz|tar\.xz|txz|gz|xz|exe)$/i.test(name) || /(^|[-_.])iec2c($|[-_.])/i.test(name);
  return hasPlatform && archiveOrBinary;
}
function assetScore(name, targetKey) {
  const lower = name.toLowerCase();
  const aliasIndex = aliases[targetKey].findIndex(token => lower.includes(token));
  return (/(matiec|iec2c)/i.test(lower) ? 100 : 0) + (/\.(zip|tar\.gz|tgz|tar\.xz|txz)$/i.test(lower) ? 10 : 0) - Math.max(0, aliasIndex);
}
function walk(dir, predicate, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    let isDirectory = entry.isDirectory();
    if (!isDirectory && entry.isSymbolicLink()) {
      try { isDirectory = fs.statSync(full).isDirectory(); } catch { /* broken symlink */ }
    }
    if (isDirectory) walk(full, predicate, found);
    else if (predicate(full, entry.name)) found.push(full);
  }
  return found;
}

async function main() {
  if (!aliases[target]) fail(`Unsupported target '${target}'.`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });

  let assetUrl = process.env.MATIEC_ASSET_URL || '';
  let release = null;
  if (!assetUrl) {
    const response = await fetch(api, {
      headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'SoftPLC-build', ...(process.env.GITHUB_TOKEN ? { 'Authorization': `Bearer ${process.env.GITHUB_TOKEN}` } : {}) }
    });
    if (!response.ok) fail(`GitHub Releases API returned HTTP ${response.status}: ${api}`);
    release = await response.json();
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const candidates = assets.filter(asset => matchesAsset(asset.name, target)).sort((a, b) => assetScore(b.name, target) - assetScore(a.name, target));
    if (candidates.length === 0 || (candidates.length > 1 && assetScore(candidates[0].name, target) === assetScore(candidates[1].name, target))) {
      const available = assets.map(asset => asset.name).join('\n  - ') || '(no release assets)';
      fail(`Cannot select a unique MatIEC archive for ${target}. Matching assets: ${candidates.length}.\n` +
        `Available assets:\n  - ${available}\n` +
        `Set MATIEC_ASSET_URL to the exact release archive URL to override automatic selection.`);
    }
    assetUrl = candidates[0].browser_download_url;
  }

  console.log(`Downloading MatIEC ${release?.tag_name || 'release asset'} for ${target}: ${assetUrl}`);
  const download = await fetch(assetUrl, { headers: { 'User-Agent': 'SoftPLC-build' } });
  if (!download.ok) fail(`MatIEC asset download failed: HTTP ${download.status}`);
  const buffer = Buffer.from(await download.arrayBuffer());
  if (!buffer.length) fail('Downloaded MatIEC archive is empty.');
  const filename = path.basename(new URL(assetUrl).pathname) || 'matiec-asset';
  const archivePath = path.join(work, filename);
  fs.writeFileSync(archivePath, buffer);

  const extractDir = path.join(work, 'extract');
  fs.mkdirSync(extractDir, { recursive: true });
  if (/\.zip$/i.test(filename)) {
    new AdmZip(archivePath).extractAllTo(extractDir, true);
  } else if (/\.(tar\.gz|tgz|tar\.xz|txz)$/i.test(filename)) {
    const result = spawnSync('tar', ['-xf', archivePath, '-C', extractDir], { stdio: 'inherit' });
    if (result.status !== 0) fail(`Could not extract ${filename} using tar (status ${result.status}).`);
  } else {
    // Some releases publish iec2c as a raw executable instead of an archive.
    fs.copyFileSync(archivePath, path.join(extractDir, target.startsWith('win32-') ? 'iec2c.exe' : 'iec2c'));
  }

  const exeName = target.startsWith('win32-') ? 'iec2c.exe' : 'iec2c';
  let compiler = walk(extractDir, (_full, name) => name.toLowerCase() === exeName.toLowerCase())[0];
  let libDir = walk(extractDir, (full, name) => name === 'lib' && fs.statSync(full).isDirectory())
    .find(dir => fs.existsSync(path.join(dir, 'iec_std_lib.h')) || fs.existsSync(path.join(dir, 'ieclib.h')) || fs.existsSync(path.join(dir, 'C', 'iec_std_lib.h')));
  if (!compiler) fail(`Release asset does not contain ${exeName}.`);

  // Releases may contain only the platform executable. Obtain the matching
  // source tag for standard headers; try codeload first, then GitHub archive.
  // Some source archives expose lib through a symlink, so walk() follows those.
  function locateLibrary(rootDir) {
    const headerNames = new Set(['iec_std_lib.h', 'ieclib.h']);
    const header = walk(rootDir, (_full, name) => headerNames.has(name))[0];
    if (header) {
      let dir = path.dirname(header);
      // Standard layout is <repo>/lib/C/iec_std_lib.h; return <repo>/lib.
      while (dir !== rootDir && path.basename(dir) !== 'lib') dir = path.dirname(dir);
      if (path.basename(dir) === 'lib') return dir;
      // Some packaged releases put the C headers directly in the library root.
      return path.dirname(header);
    }
    // Older/forked releases may omit iec_std_lib.h but retain the canonical
    // C runtime headers. Require a recognizable pair to avoid selecting an
    // unrelated directory also named "lib".
    const accessor = walk(rootDir, (_full, name) => name === 'accessor.h')[0];
    const types = walk(rootDir, (_full, name) => name === 'iec_types.h')[0];
    if (accessor && types && path.dirname(accessor) === path.dirname(types)) {
      let dir = path.dirname(accessor);
      while (dir !== rootDir && path.basename(dir) !== 'lib') dir = path.dirname(dir);
      return path.basename(dir) === 'lib' ? dir : path.dirname(accessor);
    }
    return null;
  }
  libDir = locateLibrary(extractDir);

  if (!libDir && release?.tag_name) {
    const sourceDir = path.join(work, 'source');
    fs.mkdirSync(sourceDir, { recursive: true });
    const sourceUrls = [
      `https://codeload.github.com/${repo}/tar.gz/refs/tags/${encodeURIComponent(release.tag_name)}`,
      `https://github.com/${repo}/archive/refs/tags/${encodeURIComponent(release.tag_name)}.tar.gz`
    ];
    for (const sourceUrl of sourceUrls) {
      console.log(`MatIEC headers not present in binary asset; trying source archive: ${sourceUrl}`);
      try {
        const sourceResponse = await fetch(sourceUrl, { headers: { 'User-Agent': 'SoftPLC-build' } });
        if (!sourceResponse.ok) {
          console.warn(`[MatIEC release] Source archive returned HTTP ${sourceResponse.status}.`);
          continue;
        }
        const sourceArchive = path.join(work, `matiec-source-${sourceUrls.indexOf(sourceUrl)}.tar.gz`);
        fs.writeFileSync(sourceArchive, Buffer.from(await sourceResponse.arrayBuffer()));
        const extracted = spawnSync('tar', ['-xzf', sourceArchive, '-C', sourceDir], { stdio: 'inherit' });
        if (extracted.status !== 0) {
          console.warn(`[MatIEC release] Could not extract source archive (status ${extracted.status}).`);
          continue;
        }
        libDir = locateLibrary(sourceDir);
        if (libDir) break;
      } catch (error) {
        console.warn(`[MatIEC release] Source archive attempt failed: ${error.message}`);
      }
    }
  }
  if (!libDir) fail('Could not obtain MatIEC lib/ headers from release asset or matching source tag.');

  const platformDir = path.join(out, target);
  const sharedLibDir = path.join(out, 'matiec', 'lib');
  fs.mkdirSync(platformDir, { recursive: true });
  fs.rmSync(sharedLibDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(sharedLibDir), { recursive: true });
  fs.cpSync(compiler, path.join(platformDir, exeName));
  fs.cpSync(libDir, sharedLibDir, { recursive: true });
  if (!target.startsWith('win32-')) fs.chmodSync(path.join(platformDir, exeName), 0o755);

  const license = walk(extractDir, (_full, name) => /^copying(\.txt)?$/i.test(name))[0];
  if (license) {
    fs.mkdirSync(path.join(root, 'licenses'), { recursive: true });
    fs.copyFileSync(license, path.join(root, 'licenses', 'MATIEC-COPYING'));
  }
  console.log(`MatIEC ready: ${path.join(platformDir, exeName)}; headers: ${sharedLibDir}`);
}

main().catch(error => fail(error.stack || error.message));
