const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

const root = resolve(__dirname, '..');
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const versionFiles = [
  ['packages/app/package.json', /^(  "version": ")([^"]+)(")/m],
  ['packages/app/src-tauri/tauri.conf.json', /^(  "version": ")([^"]+)(")/m],
  ['package-lock.json', /^(    "packages\/app": \{\r?\n      "name": "authenticator-app",\r?\n      "version": ")([^"]+)(")/m],
  ['packages/app/src-tauri/Cargo.toml', /^(\[package\]\r?\nname = "authenticator"\r?\nversion = ")([^"]+)(")/m],
  ['packages/app/src-tauri/Cargo.lock', /^(\[\[package\]\]\r?\nname = "authenticator"\r?\nversion = ")([^"]+)(")/m],
];

function readVersions() {
  return versionFiles.map(([name, pattern], index) => {
    const path = resolve(root, name);
    const text = readFileSync(path, 'utf8');
    const version = text.match(pattern)?.[2];
    if (version === undefined || (index === 0 && !semver.test(version))) {
      throw Error(`${name} 中没有有效的应用版本字段。`);
    }
    return { name, path, text, pattern, version };
  });
}

function updateVersions(files, next, { dryRun = false } = {}) {
  const changed = files.filter(file => file.version !== next);
  for (const { name, version } of changed) {
    console.log(`${dryRun ? '将更新' : '更新'} ${name} (${version} → ${next})`);
  }
  if (dryRun) return;

  const touched = [];
  try {
    for (const file of changed) {
      touched.push(file);
      writeFileSync(file.path, file.text.replace(file.pattern, (_, prefix, version, suffix) => prefix + next + suffix));
    }
  } catch (error) {
    for (const { name, path, text } of touched.reverse()) {
      try { writeFileSync(path, text); } catch { console.error(`未能还原 ${name}，请检查其版本。`); }
    }
    throw error;
  }
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const dryRun = args.length === 1 && args[0] === '--dry-run';
    if (args.length && !dryRun) throw Error('用法：npm run sync:versions -- [--dry-run]');
    const files = readVersions();
    const { version } = files[0];
    if (files.every(file => file.version === version)) {
      console.log(`所有版本文件均为 ${version}。`);
    } else {
      updateVersions(files, version, { dryRun });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { readVersions, semver, updateVersions };
