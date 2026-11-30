import { normalizeAccount } from './otp.js';

const storageKey = 'codevault.local.v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const iterations = 600000;
const uuid = /^[0-9a-f-]{36}$/;

export function encodeBytes(bytes) {
  let data = '';
  for (const byte of bytes) data += String.fromCharCode(byte);
  return btoa(data);
}

export function decodeBytes(data) {
  return Uint8Array.from(atob(data), character => character.charCodeAt(0));
}

export function randomSalt() {
  return encodeBytes(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKey(password, salt) {
  const bytes = decodeBytes(salt);
  if (bytes.length !== 16) throw Error('加密盐值无效。');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes, iterations },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(key, payload, context) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    key, encoder.encode(JSON.stringify(payload)));
  return { v: 1, iv: encodeBytes(iv), data: encodeBytes(new Uint8Array(data)) };
}

export async function open(key, envelope, context) {
  if (envelope?.v !== 1 || decodeBytes(envelope.iv).length !== 12) throw Error('加密数据格式无效。');
  const clear = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: decodeBytes(envelope.iv), additionalData: encoder.encode(context),
  }, key, decodeBytes(envelope.data));
  return JSON.parse(decoder.decode(clear));
}

export function validateRecords(records) {
  if (!Array.isArray(records)) throw Error('账号记录格式无效。');
  const unique = new Set();
  return records.map(({ id, at, device, deleted, account }) => {
    if (!/^[0-9a-f]{64}$/.test(id) || !Number.isSafeInteger(at) || at < 0 ||
      !uuid.test(device) || typeof deleted !== 'boolean' || unique.has(id)) throw Error('账号记录格式无效。');
    unique.add(id);
    return deleted ? { id, at, device, deleted } : { id, at, device, deleted, account: normalizeAccount(account) };
  });
}

export function mergeRecords(...sets) {
  const merged = new Map();
  for (const record of sets.flat()) {
    const existing = merged.get(record.id);
    if (!existing || record.at > existing.at ||
      (record.at === existing.at && (Number(record.deleted) - Number(existing.deleted) ||
        record.device.localeCompare(existing.device)) > 0)) merged.set(record.id, record);
  }
  return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function equalRecords(left, right) {
  return JSON.stringify(mergeRecords(left)) === JSON.stringify(mergeRecords(right));
}

export function orderedAccounts(records, order = []) {
  const positions = new Map(order.map((id, index) => [id, index]));
  const position = id => positions.get(id) ?? order.length;
  return records.filter(record => !record.deleted).sort((a, b) =>
    position(a.id) - position(b.id) ||
    (a.account.issuer || a.account.label).localeCompare(b.account.issuer || b.account.label, 'zh-CN') ||
    a.account.label.localeCompare(b.account.label, 'zh-CN'));
}

export function nextTimestamp(records) {
  return records.reduce((next, record) => Math.max(next, record.at + 1), Date.now());
}

export const isVaultChange = event => event.key === storageKey || event.key === null;

export function vaultNeedsPassword() {
  let saved;
  try {
    saved = localStorage.getItem(storageKey);
    return saved !== null && JSON.parse(saved)?.automatic !== true;
  } catch {
    return Boolean(saved);
  }
}

async function localKey(create) {
  const candidate = create
    ? await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : null;
  let key;
  try {
    key = await new Promise((resolve, reject) => {
      const request = indexedDB.open(storageKey, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('keys');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('keys', create ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('keys');
        const read = store.get('vault');
        let stored;
        read.onsuccess = () => {
          stored = read.result ?? candidate;
          if (!read.result && candidate) store.add(candidate, 'vault');
        };
        transaction.oncomplete = () => { db.close(); resolve(stored); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    });
  } catch {
    throw Error('无法访问本机加密密钥，请检查此应用的存储权限。');
  }
  if (!key) throw Error('找不到本机加密密钥，无法打开保险库。');
  return key;
}

export async function openVault(password) {
  const saved = localStorage.getItem(storageKey);
  const create = saved === null;
  let header;
  try { header = create ? { automatic: true } : JSON.parse(saved); }
  catch { throw Error('本机保险库已损坏。'); }
  const automatic = header?.automatic === true;
  if (!automatic && typeof password !== 'string') throw Error('请输入本机保险库密码。');
  let key;
  let revision = saved;
  let state = { device: crypto.randomUUID(), records: [], own: [], order: [], sync: null };
  if (automatic) key = await localKey(create);
  if (!create) {
    try {
      if (!automatic) key = await deriveKey(password, header.salt);
      state = await open(key, header, storageKey);
      if (!uuid.test(state.device)) throw Error();
      state.records = validateRecords(state.records);
      state.own = validateRecords(state.own);
      state.order = Array.isArray(state.order) ? [...new Set(state.order.filter(id => typeof id === 'string'))] : [];
    } catch {
      throw Error(automatic ? '本机保险库已损坏。' : '密码错误，或本机保险库已损坏。');
    }
  }

  async function write(next) {
    const body = await seal(key, next, storageKey);
    if (localStorage.getItem(storageKey) !== revision) throw Error('另一窗口更新了保险库，请重试。');
    const serialized = JSON.stringify({ ...body, ...(automatic ? { automatic } : { salt: header.salt }) });
    localStorage.setItem(storageKey, serialized);
    revision = serialized;
  }
  if (create) await write(state);
  return { state, write, passwordProtected: !automatic };
}
