import { decodeBytes, deriveKey, encodeBytes, equalRecords, mergeRecords, open, seal, validateRecords } from './vault.js';

export const syncPrefix = 'authenticator.sync.v1.';
const chunkSize = 7000;
const maxChunks = 14;
const headerPattern = /^authenticator\.sync\.v1\.[a-f0-9-]{36}$/;
const encoder = new TextEncoder();

async function digest(data) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(data));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function hasAccountKey(header) {
  return header != null && Object.hasOwn(header, 'key');
}

function importSyncKey(encodedKey, usage) {
  const raw = decodeBytes(encodedKey);
  if (raw.length !== 32) throw Error('浏览器同步密钥格式无效。');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [usage]);
}

async function readDevice(storage, name, header, legacyPassword) {
  const accountProtected = hasAccountKey(header);
  if (!Number.isInteger(header?.count) || header.count < 1 || header.count > maxChunks ||
      typeof (accountProtected ? header.key : header.salt) !== 'string' ||
      !/^[0-9a-f]{64}$/.test(header.hash)) {
    throw Error('浏览器同步数据格式无效。');
  }
  const values = Array.from({ length: header.count }, (_, index) => storage[name + '.' + index]);
  const data = values.join('');
  if (values.some(value => typeof value !== 'string' || value.length > chunkSize) ||
      await digest(data) !== header.hash) {
    throw Error('浏览器正在接收保险库数据，请稍后重试。');
  }
  try {
    const key = accountProtected
      ? await importSyncKey(header.key, 'decrypt')
      : await deriveKey(legacyPassword, header.salt);
    const body = await open(key, JSON.parse(data), name);
    return validateRecords(body.records);
  } catch (cause) {
    throw Error(accountProtected ? '无法读取浏览器同步保险库。' : '无法迁移旧版浏览器同步保险库。', { cause });
  }
}

export async function syncBrowser(area, state, saveMerged) {
  const storage = await area.get(null);
  const name = syncPrefix + state.device;
  const headers = Object.entries(storage).filter(([key]) => headerPattern.test(key));
  const hasAccountBackups = headers.some(([, header]) => hasAccountKey(header));
  const legacyPassword = state.sync?.provider === 'browser' ? state.sync.password : undefined;
  if (headers.length && !hasAccountBackups && !legacyPassword) {
    throw Error('请先在已启用旧版同步的设备上更新并打开扩展，迁移旧版备份。');
  }

  const peers = [];
  const legacy = [];
  let current = [];
  for (const [key, header] of headers) {
    if (!hasAccountKey(header)) {
      if (legacyPassword) legacy.push(await readDevice(storage, key, header, legacyPassword));
      continue;
    }
    const records = await readDevice(storage, key, header);
    if (key === name) current = records;
    else peers.push(records);
  }

  const otherRecords = mergeRecords(...peers);
  const records = mergeRecords(state.records, current, otherRecords, ...legacy);
  await saveMerged?.(records);

  const otherById = new Map(otherRecords.map(record => [record.id, record]));
  // Each device writes its own snapshot so concurrent updates can be merged.
  const published = mergeRecords(current, records.filter(record =>
    JSON.stringify(record) !== JSON.stringify(otherById.get(record.id))));
  const previous = storage[name];
  if (hasAccountKey(previous) ? equalRecords(published, current) : !previous && !published.length && peers.length) {
    return records;
  }

  // Edge syncs the random key alongside the ciphertext. Access follows the browser account.
  const encodedKey = hasAccountKey(previous) ? previous.key : encodeBytes(crypto.getRandomValues(new Uint8Array(32)));
  const key = await importSyncKey(encodedKey, 'encrypt');
  const data = JSON.stringify(await seal(key, { records: published }, name));
  const count = Math.ceil(data.length / chunkSize);
  if (count > maxChunks) throw Error('保险库超过浏览器同步容量，账号仍保存在本机。');
  const updates = { [name]: { count, key: encodedKey, hash: await digest(data) } };
  for (let index = 0; index < count; index++) {
    updates[name + '.' + index] = data.slice(index * chunkSize, (index + 1) * chunkSize);
  }
  try {
    await area.set(updates);
    const stale = Array.from({ length: Math.max(0, (previous?.count ?? 0) - count) },
      (_, index) => name + '.' + (index + count));
    if (stale.length) await area.remove(stale).catch(() => {});
  } catch (error) {
    if (/quota/i.test(error.message)) throw Error('浏览器同步配额已满，账号仍保存在本机。');
    throw error;
  }
  return records;
}
