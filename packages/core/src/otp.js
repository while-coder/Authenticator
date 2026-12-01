const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const algorithms = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

export function encodeBase32(bytes) {
  let result = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(buffer >>> bits) & 31];
    }
  }
  if (bits) result += alphabet[(buffer << (5 - bits)) & 31];
  return result;
}

export function decodeBase32(input) {
  const value = input.toUpperCase().replace(/\s+/g, '').replace(/=+$/, '');
  if (!/^[A-Z2-7]+$/.test(value) || value.length > 1024) throw Error('请输入有效的 Base32 密钥。');
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const character of value) {
    buffer = (buffer << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 255);
    }
  }
  const decoded = Uint8Array.from(bytes);
  if (!decoded.length || encodeBase32(decoded) !== value) throw Error('Base32 密钥长度或填充无效。');
  return decoded;
}

export function normalizeAccount(account) {
  const label = account.label.trim();
  const issuer = account.issuer.trim();
  const algorithm = account.algorithm.toUpperCase().replace('-', '');
  const digits = Number(account.digits);
  const period = Number(account.period);
  if (!label || label.length > 200 || issuer.length > 200) throw Error('账号名或服务名长度无效。');
  if (!Object.hasOwn(algorithms, algorithm) || ![6, 7, 8].includes(digits) ||
      !Number.isInteger(period) || period < 1 || period > 3600) throw Error('账号使用了不支持的 TOTP 参数。');
  return { label, issuer, secret: encodeBase32(decodeBase32(account.secret)), algorithm, digits, period };
}

export async function accountId({ secret, algorithm, digits, period }) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
    JSON.stringify([secret, algorithm, digits, period])
  ));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function importTotpKey(account) {
  return crypto.subtle.importKey('raw', decodeBase32(account.secret),
    { name: 'HMAC', hash: algorithms[account.algorithm] }, false, ['sign']);
}

export async function totp(account, time = Date.now(), key = null) {
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(time / 1000 / account.period)));
  const bytes = new DataView(await crypto.subtle.sign('HMAC', key ?? await importTotpKey(account), counter));
  const offset = bytes.getUint8(bytes.byteLength - 1) & 15;
  const code = (bytes.getUint32(offset) & 0x7fffffff) % 10 ** account.digits;
  return String(code).padStart(account.digits, '0');
}

function splitLabel(label, issuer = '') {
  const colon = label.indexOf(':');
  return colon < 0 ? { label, issuer } :
    { label: label.slice(colon + 1), issuer: issuer || label.slice(0, colon) };
}

export function formatAccountUri({ label, issuer, secret, algorithm, digits, period }) {
  let path = encodeURIComponent(label);
  if (issuer || label.includes(':') || label === '.' || label === '..') {
    const prefix = issuer.includes(':') ? '' : encodeURIComponent(issuer);
    path = prefix + ':' + path;
  }
  const params = new URLSearchParams({ secret, algorithm, digits, period });
  if (issuer) params.set('issuer', issuer);
  return 'otpauth://totp/' + path + '?' + params;
}

export function formatAccountsTxt(accounts) {
  return accounts.map(formatAccountUri).join('\n') + '\n';
}

function parseKeyUri(url) {
  if (url.hostname !== 'totp') throw Error('此二维码不是基于时间的 TOTP 设置码。');
  const params = url.searchParams;
  return normalizeAccount({
    ...splitLabel(decodeURIComponent(url.pathname.slice(1)), params.get('issuer') ?? ''),
    secret: params.get('secret') ?? '',
    algorithm: params.get('algorithm') ?? 'SHA1',
    digits: params.get('digits') ?? 6,
    period: params.get('period') ?? 30,
  });
}

function protobuf(bytes) {
  let offset = 0;
  function integer() {
    let value = 0n;
    for (let shift = 0n; shift < 70n && offset < bytes.length; shift += 7n) {
      const byte = bytes[offset++];
      value |= BigInt(byte & 127) << shift;
      if (!(byte & 128)) return value;
    }
    throw Error('Google 迁移码的数据不完整。');
  }
  const fields = new Map();
  while (offset < bytes.length) {
    const tag = Number(integer());
    const field = tag >>> 3;
    const wire = tag & 7;
    if (!field) throw Error('Google 迁移码格式无效。');
    let value;
    if (wire === 0) value = integer();
    else if (wire === 2) {
      const length = Number(integer());
      if (length > bytes.length - offset) throw Error('Google 迁移码的数据不完整。');
      value = bytes.subarray(offset, offset + length);
      offset += length;
    } else if (wire === 1 || wire === 5) {
      offset += wire === 1 ? 8 : 4;
      if (offset > bytes.length) throw Error('Google 迁移码的数据不完整。');
      continue;
    } else throw Error('Google 迁移码格式无效。');
    if (!fields.has(field)) fields.set(field, []);
    fields.get(field).push(value);
  }
  return fields;
}

function parseMigration(url) {
  const payload = url.searchParams.get('data');
  if (url.hostname !== 'offline' || !payload) throw Error('Google 迁移码缺少账号数据。');
  const fields = protobuf(Uint8Array.from(atob(payload.replaceAll(' ', '+').replaceAll('-', '+')
    .replaceAll('_', '/')), character => character.charCodeAt(0)));
  const size = Number(fields.get(3)?.[0] ?? 1n);
  const index = Number(fields.get(4)?.[0] ?? 0n);
  if (Number(fields.get(2)?.[0] ?? 1n) !== 1 || size < 1 || size > 100 || index < 0 || index >= size) {
    throw Error('无法读取此版本的 Google 迁移码。');
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const accounts = [];
  let skipped = 0;
  for (const raw of fields.get(1) ?? []) {
    const values = protobuf(raw);
    const algorithm = ['SHA1', 'SHA1', 'SHA256', 'SHA512'][Number(values.get(4)?.[0] ?? 0n)];
    const digits = [6, 6, 8][Number(values.get(5)?.[0] ?? 0n)];
    if (Number(values.get(6)?.[0]) !== 2 || !algorithm || !digits) {
      skipped++;
      continue;
    }
    accounts.push(normalizeAccount({
      ...splitLabel(decoder.decode(values.get(2)?.[0]), decoder.decode(values.get(3)?.[0])),
      secret: encodeBase32(values.get(1)?.[0] ?? []), algorithm, digits, period: 30,
    }));
  }
  return { accounts, skipped, batch: { id: String(fields.get(5)?.[0] ?? 0n), size, index } };
}

export function parseImport(value) {
  if (value.length > 65536) throw Error('二维码数据过大。');
  const url = new URL(value.trim());
  if (url.protocol === 'otpauth:') return { accounts: [parseKeyUri(url)], skipped: 0, batch: null };
  if (url.protocol === 'otpauth-migration:') return parseMigration(url);
  throw Error('请使用 TOTP 设置码或 Google Authenticator 迁移码。');
}

function fileAccount(entry) {
  if (!entry || typeof entry.label !== 'string' || typeof entry.secret !== 'string' ||
      (entry.issuer !== undefined && typeof entry.issuer !== 'string') ||
      (entry.algorithm !== undefined && typeof entry.algorithm !== 'string') ||
      (entry.digits !== undefined && !Number.isInteger(entry.digits)) ||
      (entry.period !== undefined && !Number.isInteger(entry.period)) ||
      (entry.type !== undefined && entry.type !== 'totp')) {
    throw Error('请输入有效的 TOTP 账号对象。');
  }
  return normalizeAccount({ issuer: '', algorithm: 'SHA1', digits: 6, period: 30, ...entry });
}

export function parseImportFile(text) {
  const value = text.trim();
  let entries;
  if (/^[\[{]/.test(value)) {
    try { entries = JSON.parse(value); }
    catch { throw Error('JSON 文件格式无效。'); }
    if (!Array.isArray(entries)) throw Error('JSON 文件应包含一个链接或账号对象的数组。');
  } else {
    entries = value.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  }
  if (!entries.length) throw Error('文件中没有账号或设置链接。');

  const accounts = [];
  const batches = new Map();
  let skipped = 0;
  for (const [index, entry] of entries.entries()) {
    try {
      if (typeof entry !== 'string') {
        accounts.push(fileAccount(entry));
        continue;
      }
      const result = parseImport(entry);
      const part = result.batch;
      if (!part || part.size === 1) {
        accounts.push(...result.accounts);
        skipped += result.skipped;
        continue;
      }
      const key = part.id + ':' + part.size;
      if (!batches.has(key)) batches.set(key, { size: part.size, parts: new Map() });
      batches.get(key).parts.set(part.index, result);
    } catch {
      throw Error('第 ' + (index + 1) + ' 项无法导入，请检查 TOTP 设置链接、Google 迁移链接或账号字段。');
    }
  }
  for (const { size, parts } of batches.values()) {
    if (parts.size !== size) throw Error('文件中的 Google 迁移码不完整，请在同一个文件中提供同批次的所有链接。');
    for (let index = 0; index < size; index++) {
      const part = parts.get(index);
      accounts.push(...part.accounts);
      skipped += part.skipped;
    }
  }
  return { accounts, skipped };
}
