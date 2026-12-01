import { deriveKey, equalRecords, mergeRecords, open, randomSalt, seal, validateRecords } from '../../app/src/vault.js';

export const syncPrefix = 'authenticator.sync.v1.';
const chunkSize = 7000;
const maxChunks = 14;
const headerPattern = /^authenticator\.sync\.v1\.([a-f0-9-]{36})$/;
const encoder = new TextEncoder();

async function digest(data) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(data));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readDevice(storage, name, header, password, cache) {
  if (!Number.isInteger(header?.count) || header.count < 1 || header.count > maxChunks ||
      typeof header.salt !== 'string' || !/^[0-9a-f]{64}$/.test(header.hash)) {
    throw Error('浏览器同步数据格式无效。');
  }
  const names = Array.from({ length: header.count }, (_, index) => name + '.' + index);
  const values = names.map(key => storage[key]);
  const data = values.join('');
  if (values.some(value => typeof value !== 'string' || value.length > chunkSize) ||
      await digest(data) !== header.hash) {
    throw Error('浏览器正在接收保险库数据，请稍后重试。');
  }
  try {
    if (!cache.has(header.salt)) cache.set(header.salt, await deriveKey(password, header.salt));
    const body = await open(cache.get(header.salt), JSON.parse(data), name);
    return validateRecords(body.records);
  } catch {
    throw Error('浏览器同步密码不匹配，或远程保险库已损坏。');
  }
}

export async function syncBrowser(area, password, state, cache, saveMerged) {
  const storage = await area.get(null);
  const name = syncPrefix + state.device;
  const remote = [];
  let current = [];
  for (const [key, header] of Object.entries(storage)) {
    if (!headerPattern.test(key)) continue;
    const records = await readDevice(storage, key, header, password, cache);
    if (key === name) current = records;
    else remote.push(records);
  }

  const otherRecords = mergeRecords(...remote);
  const records = mergeRecords(state.records, current, otherRecords);
  await saveMerged?.(records);

  const otherById = new Map(otherRecords.map(record => [record.id, record]));
  const currentIds = new Set(current.map(record => record.id));
  // Each device writes its own key space. Keep prior published records until another
  // revision replaces them, and publish local revisions peers do not already have.
  const published = records.filter(record => currentIds.has(record.id) ||
    JSON.stringify(record) !== JSON.stringify(otherById.get(record.id)));
  if (Object.hasOwn(storage, name) ? equalRecords(published, current) : !published.length && remote.length) {
    return records;
  }

  const salt = storage[name]?.salt ?? randomSalt();
  if (!cache.has(salt)) cache.set(salt, await deriveKey(password, salt));
  const data = JSON.stringify(await seal(cache.get(salt), { records: published }, name));
  const count = Math.ceil(data.length / chunkSize);
  if (count > maxChunks) throw Error('保险库超过浏览器同步容量，账号仍保存在本机。');
  const updates = { [name]: { count, salt, hash: await digest(data) } };
  for (let index = 0; index < count; index++) {
    updates[name + '.' + index] = data.slice(index * chunkSize, (index + 1) * chunkSize);
  }
  try {
    await area.set(updates);
    const stale = Array.from({ length: Math.max(0, (storage[name]?.count ?? 0) - count) },
      (_, index) => name + '.' + (index + count));
    if (stale.length) await area.remove(stale).catch(() => {});
  } catch (error) {
    if (/quota/i.test(error.message)) throw Error('浏览器同步配额已满，账号仍保存在本机。');
    throw error;
  }
}
