const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

const root = resolve(__dirname, '..');
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const packageVersion = /^(  "version": ")([^"]*)(")/m;
const versionFiles = [
  ['package.json', packageVersion],
  ['packages/app/package.json', packageVersion],
  ['packages/core/package.json', packageVersion],
  ['packages/extension/package.json', packageVersion],
  ['packages/extension/public/manifest.json', packageVersion],
  ['package-lock.json', packageVersion,
    /^(    "": \{\r?\n      "name": "authenticator",\r?\n      "version": ")([^"]*)(")/m,
    /^(    "packages\/app": \{\r?\n      "name": "authenticator-app",\r?\n      "version": ")([^"]*)(")/m,
    /^(    "packages\/core": \{\r?\n      "name": "@authenticator\/core",\r?\n      "version": ")([^"]*)(")/m,
    /^(    "packages\/extension": \{\r?\n      "name": "authenticator-extension",\r?\n      "version": ")([^"]*)(")/m],
  ['packages/app/src-tauri/Cargo.toml', /^(\[package\]\r?\nname = "authenticator"\r?\nversion = ")([^"]+)(")/m],
  ['packages/app/src-tauri/Cargo.lock', /^(\[\[package\]\]\r?\nname = "authenticator"\r?\nversion = ")([^"]+)(")/m],
];

function readVersions() {
  const files = versionFiles.map(([name, ...patterns]) => {
    const path = resolve(root, name);
    const text = readFileSync(path, 'utf8');
    const entries = patterns.map(pattern => {
      const version = text.match(pattern)?.[2];
      if (version === undefined) throw Error(`${name} 缺少版本字段。`);
      return { pattern, version };
    });
    return { name, path, text, entries };
  });
  const { version } = files[0].entries[0];
  if (!semver.test(version)) throw Error('根 package.json 的版本必须为 X.Y.Z。');
  return { files, version };
}

function assertVersions(files, version) {
  const inconsistent = files.find(file => file.entries.some(entry => entry.version !== version));
  if (inconsistent) {
    throw Error(`${inconsistent.name} 的版本与根版本 ${version} 不一致。请先运行 npm run sync:versions。`);
  }
}

function updateVersions(files, next, { dryRun = false } = {}) {
  const changed = files.filter(file => file.entries.some(entry => entry.version !== next));
  for (const { name, entries } of changed) {
    const previous = [...new Set(entries.map(entry => entry.version))].join(', ');
    console.log(`${dryRun ? '将更新' : '更新'} ${name} (${previous} → ${next})`);
  }
  if (dryRun) return;

  const touched = [];
  try {
    for (const file of changed) {
      const content = file.entries.reduce((text, { pattern }) =>
        text.replace(pattern, (_, prefix, version, suffix) => prefix + next + suffix), file.text);
      touched.push(file);
      writeFileSync(file.path, content);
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
    const { files, version } = readVersions();
    if (files.every(file => file.entries.every(entry => entry.version === version))) {
      console.log(`所有版本文件均为 ${version}。`);
    } else {
      updateVersions(files, version, { dryRun });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { assertVersions, readVersions, semver, updateVersions };
