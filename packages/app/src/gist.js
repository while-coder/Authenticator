import { deriveKey, equalRecords, mergeRecords, open, randomSalt, seal, validateRecords } from './vault.js';

const manifestName = 'authenticator.json';
const filenamePattern = /^authenticator-device-[0-9a-f-]{36}\.json$/;
const manifestContext = 'authenticator.gist.v1';
const maxFileSize = 900000;
const pageSize = 100;

export function gistId(input) {
  const match = input.trim().match(/^(?:https:\/\/gist\.github\.com\/[\w-]+\/)?([0-9a-f]{16,64})\/?$/i);
  if (!match) throw Error('请输入有效的 Gist ID 或链接。');
  return match[1].toLowerCase();
}

async function request(token, id, files, signal, page = 1) {
  const endpoint = id ? '/' + id : files ? '' : `?per_page=${pageSize}&page=${page}`;
  const response = await fetch('https://api.github.com/gists' + endpoint, {
    method: files ? (id ? 'PATCH' : 'POST') : 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      ...(files ? { 'Content-Type': 'application/json' } : {}),
    },
    cache: 'no-store', redirect: 'error', credentials: 'omit',
    signal,
    body: files ? JSON.stringify(id ? { files } : { public: false, description: 'Authenticator encrypted backup', files }) : undefined,
  });
  if (!response.ok) {
    const hints = {
      401: 'GitHub 令牌无效或已过期。',
      403: 'GitHub 拒绝了请求。请检查令牌权限，或稍后重试。',
      404: '找不到 Gist。请检查 ID 和访问权限。',
      422: 'GitHub 拒绝保存。请检查 Gist 状态和令牌权限。',
      429: 'GitHub 请求过于频繁，请稍后重试。',
    };
    throw Error(hints[response.status] ?? 'GitHub 请求失败（' + response.status + '）。');
  }
  return response.json();
}

async function findGist(config, signal) {
  let oldest;
  for (let page = 1; ; page++) {
    const gists = await request(config.token, '', null, signal, page);
    if (!Array.isArray(gists)) throw Error('无法读取 GitHub Gist 列表。');
    for (const gist of gists) {
      if (gist.public !== false || !gist.files?.[manifestName]) continue;
      if (!oldest || gist.created_at < oldest.created_at) oldest = gist;
    }
    if (gists.length < pageSize) return oldest ? gistId(oldest.id) : '';
  }
}

function deviceFile(device) {
  return 'authenticator-device-' + device + '.json';
}

function jsonFile(value) {
  const content = JSON.stringify(value);
  if (content.length > maxFileSize) throw Error('加密备份超过单文件同步上限。');
  return { content };
}

function readFile(file) {
  if (!file || file.truncated || typeof file.content !== 'string' || file.content.length > maxFileSize) {
    throw Error('Gist 备份文件缺失或超过同步上限。');
  }
  return JSON.parse(file.content);
}

async function readRemote(config, cache, signal) {
  const remote = await request(config.token, config.id, null, signal);
  if (remote.public !== false || remote.truncated || !remote.files) throw Error('请选择包含 Authenticator 备份的非公开 Gist。');
  const manifest = readFile(remote.files[manifestName]);
  const key = await getKey(config, manifest.salt, cache);
  try {
    const metadata = await open(key, manifest, manifestContext);
    if (metadata.format !== manifestContext) throw Error();
  } catch {
    throw Error('保险库密码错误，或 Gist 备份已损坏。');
  }
  const snapshots = new Map();
  for (const [name, file] of Object.entries(remote.files)) {
    if (!filenamePattern.test(name)) continue;
    snapshots.set(name, validateRecords(await open(key, readFile(file), name)));
  }
  return { key, snapshots };
}

async function getKey(config, salt, cache) {
  const identity = config.id + ':' + salt;
  if (cache?.identity === identity && cache.password === config.password) return cache.key;
  const key = await deriveKey(config.password, salt);
  if (cache) Object.assign(cache, { identity, password: config.password, key });
  return key;
}

export async function connectGist(config, state, cache, signal) {
  const own = state.records;
  const existingId = config.id || await findGist(config, signal);
  if (existingId) return syncGist({ ...config, id: existingId }, { ...state, own }, cache, signal);
  const salt = randomSalt();
  const key = await getKey(config, salt, null);
  const name = deviceFile(state.device);
  const remote = await request(config.token, '', {
    [manifestName]: jsonFile({ salt, ...await seal(key, { format: manifestContext }, manifestContext) }),
    [name]: jsonFile(await seal(key, own, name)),
  }, signal);
  const id = gistId(remote.id);
  Object.assign(cache, { identity: id + ':' + salt, password: config.password, key });
  return { ...state, own, sync: { ...config, id, lastSync: Date.now() } };
}

export async function syncGist(config, state, cache, signal) {
  const { key, snapshots } = await readRemote(config, cache, signal);
  const name = deviceFile(state.device);
  const current = snapshots.get(name) ?? [];
  const own = mergeRecords(current, state.own);
  const records = mergeRecords(state.records, own, ...snapshots.values());
  if (!equalRecords(current, own)) {
    await request(config.token, config.id, { [name]: jsonFile(await seal(key, own, name)) }, signal);
  }
  return { ...state, records, own, sync: { ...config, lastSync: Date.now() } };
}
