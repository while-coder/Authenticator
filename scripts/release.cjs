const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
const { createInterface } = require('node:readline/promises');
const { assertVersions, readVersions, semver, updateVersions } = require('./sync-versions.cjs');

const root = resolve(__dirname, '..');
const bumps = ['major', 'minor', 'patch'];

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

async function release() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('npm run release -- [patch|minor|major|X.Y.Z] [--dry-run]');
    console.log('指定新版本时更新版本文件。省略版本时为当前已提交的版本打标签并推送。');
    return;
  }
  const dryRun = args.includes('--dry-run');
  const versions = args.filter(arg => arg !== '--dry-run');
  const [requested] = versions;
  if (versions.length > 1 || (requested && !bumps.includes(requested) && !semver.test(requested))) {
    throw Error('请指定 patch、minor、major 或 X.Y.Z。');
  }

  const { files, version: current } = readVersions();
  assertVersions(files, current);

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
  console.log(`当前版本 ${current}，目标标签 ${tag}`);
  if (next !== current) {
    updateVersions(files, next, { dryRun });
    if (!dryRun) {
      console.log('版本文件已更新。提交这些改动后，运行 npm run release 发布。');
    }
    return;
  }
  if (dryRun) {
    console.log(`将为当前版本打 ${tag} 标签并推送到 origin。`);
    return;
  }

  const branch = git('branch', '--show-current');
  if (!branch || git('status', '--porcelain')) throw Error('请在分支上提交工作区改动后再发布。');
  const head = git('rev-parse', 'HEAD');
  const ref = `refs/tags/${tag}`;
  const localTag = git('tag', '--list', tag) ? git('rev-parse', ref) : '';
  const remoteTag = git('ls-remote', '--refs', 'origin', ref).split(/\s/)[0];
  const replaceTag = Boolean(localTag || remoteTag);
  const prompt = replaceTag
    ? `${tag} 已存在，输入 y 确认替换并推送 [y/N] `
    : `按回车推送 ${branch} 和 ${tag}，Ctrl+C 取消 `;
  const input = createInterface({ input: process.stdin, output: process.stdout });
  let answer;
  try { answer = (await input.question(prompt)).trim(); } finally { input.close(); }
  if (replaceTag ? answer.toLowerCase() !== 'y' : answer !== '') return;
  if (git('branch', '--show-current') !== branch || git('rev-parse', 'HEAD') !== head || git('status', '--porcelain')) {
    throw Error('确认期间工作区已变化，请重新运行发布命令。');
  }
  const confirmedLocalTag = git('tag', '--list', tag) ? git('rev-parse', ref) : '';
  if (confirmedLocalTag !== localTag) throw Error('确认期间本地标签已变化，请重新运行发布命令。');

  git('tag', '-a', ...(localTag ? ['--force'] : []), tag, head, '-m', `Authenticator ${tag}`);
  const created = git('rev-parse', ref);
  try {
    git('push', '--atomic', `--force-with-lease=${ref}:${remoteTag}`, 'origin', `${head}:refs/heads/${branch}`, ref);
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
