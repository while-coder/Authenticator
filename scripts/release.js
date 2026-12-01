const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createInterface } = require('node:readline/promises');
const { readVersions, semver, updateVersions } = require('./sync-versions.cjs');

const root = resolve(__dirname, '..');
const bumps = ['major', 'minor', 'patch'];

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

async function confirm(prompt, expected = '') {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await input.question(prompt);
    if (answer.trim().toLowerCase() === expected) return true;
    console.log('已取消。');
    return false;
  } finally {
    input.close();
  }
}

async function release() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('npm run release -- [patch|minor|major|X.Y.Z] [--dry-run]');
    console.log('确认后同步版本文件。版本一致且已提交时，推送当前分支和版本标签。省略版本时使用当前根版本。');
    return;
  }
  const dryRun = args.includes('--dry-run');
  const versions = args.filter(arg => arg !== '--dry-run');
  const [requested] = versions;
  if (versions.length > 1 || (requested && !bumps.includes(requested) && !semver.test(requested))) {
    throw Error('请指定 patch、minor、major 或 X.Y.Z。');
  }

  const { files, version: current } = readVersions();
  let next = requested ?? current;
  const part = bumps.indexOf(requested);
  if (part !== -1) {
    next = current.split('.').map((value, index) => {
      if (index < part) return value;
      if (index === part) return (BigInt(value) + 1n).toString();
      return '0';
    }).join('.');
  }
  const tag = `v${next}`;
  const branch = git('branch', '--show-current');
  console.log(`当前版本 ${current}，目标版本 ${next}，发布标签 ${tag}`);
  console.log(`发布目标 origin，当前分支 ${branch || 'detached HEAD'}`);
  const changelog = readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8');
  if (!changelog.split(/\r?\n/).some(line => /^##\s+/.test(line) && line.slice(2).trim() === next)) {
    console.warn(`CHANGELOG.md 缺少 ${next} 的发布说明，GitHub Release 将使用默认文案。`);
  }
  if (files.some(file => file.entries.some(entry => entry.version !== next))) {
    if (dryRun) {
      updateVersions(files, next, { dryRun });
      return;
    }
    if (!await confirm('按回车更新并同步版本文件，Ctrl+C 取消 ')) return;
    const latest = readVersions();
    if (latest.files.some((file, index) => file.text !== files[index].text)) {
      throw Error('确认期间版本文件已变化，请重新运行发布命令。');
    }
    updateVersions(latest.files, next);
    console.log('版本文件已更新。提交这些改动后，运行 npm run release 发布。');
    return;
  }
  if (dryRun) {
    console.log(`将推送当前分支和标签 ${tag} 到 origin。`);
    return;
  }

  if (!branch || git('status', '--porcelain')) throw Error('请在分支上提交工作区改动后再发布。');
  const head = git('rev-parse', 'HEAD');
  const ref = `refs/tags/${tag}`;
  const localTag = git('tag', '--list', tag) ? git('rev-parse', ref) : '';
  const remoteTag = git('ls-remote', '--refs', 'origin', ref).split(/\s/)[0];
  const tagLocations = [localTag && '本地', remoteTag && 'origin'].filter(Boolean);
  console.log(`将推送分支 ${branch} 和标签 ${tag} 到 origin。`);
  if (tagLocations.length) {
    if (!await confirm(`${tag} 已存在于 ${tagLocations.join('、')}，替换并推送？[y/N] `, 'y')) return;
  } else if (!await confirm(`按回车创建 ${tag} 并推送，Ctrl+C 取消 `)) {
    return;
  }
  if (git('branch', '--show-current') !== branch || git('rev-parse', 'HEAD') !== head || git('status', '--porcelain')) {
    throw Error('确认期间工作区已变化，请重新运行发布命令。');
  }
  const confirmedLocalTag = git('tag', '--list', tag) ? git('rev-parse', ref) : '';
  if (confirmedLocalTag !== localTag) throw Error('确认期间本地标签已变化，请重新运行发布命令。');

  git('tag', '-a', ...(localTag ? ['--force'] : []), tag, head, '-m', `Authenticator ${tag}`);
  const created = git('rev-parse', ref);
  try {
    git('push', '--atomic', '--no-follow-tags', `--force-with-lease=${ref}:${remoteTag}`, 'origin', `${head}:refs/heads/${branch}`, ref);
  } catch (error) {
    git('update-ref', ref, localTag || '0'.repeat(created.length), created);
    throw error;
  }
  console.log(`已推送 ${tag}，GitHub Actions 将开始发布。`);
}

release().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
