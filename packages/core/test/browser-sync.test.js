import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { deriveKey, randomSalt, seal } from '@authenticator/core/vault';
import { accountId, normalizeAccount } from '@authenticator/core/otp';
import { syncBrowser, syncPrefix } from '@authenticator/core/browser-sync';

const legacyPassword = 'example-password-for-testing-only';
const account = normalizeAccount({
  issuer: 'Demo', label: 'sample@example.test', secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1', digits: 6, period: 30,
});
const first = { device: '00000000-0000-4000-8000-000000000001', records: [] };
const second = { device: '00000000-0000-4000-8000-000000000002', records: [] };
const id = await accountId(account);
const original = { id, at: 1, device: first.device, deleted: false, account };

function storage() {
  const data = {};
  return {
    data,
    async get() { return structuredClone(data); },
    async set(updates) { Object.assign(data, structuredClone(updates)); },
    async remove(keys) { for (const key of keys) delete data[key]; },
  };
}

test('encrypted browser sync shares and merges additions, edits and deletions across devices', async () => {
  const area = storage();
  await syncBrowser(area, { ...first, records: [original] });
  assert.ok(!JSON.stringify(area.data).includes(account.secret));
  assert.ok(!JSON.stringify(area.data).includes(account.label));
  assert.deepEqual(await syncBrowser(area, second), [original]);
  const edited = { ...original, at: 2, device: second.device, account: { ...account, label: 'Updated' } };
  await syncBrowser(area, { ...second, records: [edited] });
  assert.deepEqual(await syncBrowser(area, { ...first, records: [original] }), [edited]);
  const deleted = { id, at: 3, device: first.device, deleted: true };
  await syncBrowser(area, { ...first, records: [deleted] });
  assert.deepEqual(await syncBrowser(area, { ...second, records: [edited] }), [deleted]);
});

test('invalid key and incomplete ciphertext leave browser storage untouched', async () => {
  const area = storage();
  await syncBrowser(area, { ...first, records: [original] });
  const snapshot = await area.get();
  const name = syncPrefix + first.device;
  area.data[name].key = Buffer.alloc(31).toString('base64');
  const damaged = await area.get();
  await assert.rejects(syncBrowser(area, second), /无法读取浏览器同步保险库/);
  assert.deepEqual(await area.get(), damaged);
  await area.set(snapshot);
  delete area.data[name + '.0'];
  await assert.rejects(syncBrowser(area, second), /稍后重试/);
  assert.equal(Object.hasOwn(area.data, syncPrefix + second.device), false);
});

test('multi-item vaults fit per-item quota and round-trip', async () => {
  const area = storage();
  const records = Array.from({ length: 45 }, (_, index) => ({
    ...original, id: index.toString(16).padStart(64, '0'),
    account: { ...account, label: '测'.repeat(170) + index },
  }));
  await syncBrowser(area, { ...first, records });
  assert.ok(area.data[syncPrefix + first.device].count > 1);
  for (const [key, value] of Object.entries(area.data)) {
    assert.ok(Buffer.byteLength(key + JSON.stringify(value)) < 8192);
  }
  assert.deepEqual(await syncBrowser(area, second), records);
});

async function seedLegacy(area, device, records) {
  const name = syncPrefix + device;
  const salt = randomSalt();
  const key = await deriveKey(legacyPassword, salt);
  const data = JSON.stringify(await seal(key, { records }, name));
  const hash = createHash('sha256').update(data).digest('hex');
  await area.set({ [name]: { count: 1, salt, hash }, [name + '.0']: data });
}

test('a device with the saved password migrates all legacy records for a new device', async () => {
  const area = storage();
  const edited = { ...original, at: 2, device: second.device, account: { ...account, label: 'Updated' } };
  await seedLegacy(area, first.device, [original]);
  await seedLegacy(area, second.device, [edited]);
  const legacy = await area.get();
  const newcomer = { device: '00000000-0000-4000-8000-000000000003', records: [] };
  await assert.rejects(syncBrowser(area, newcomer), /迁移旧版备份/);
  assert.deepEqual(await area.get(), legacy);
  const sync = { provider: 'browser', password: legacyPassword };
  const merged = await syncBrowser(area, { ...first, sync, records: [] });
  assert.deepEqual(merged, [edited]);
  assert.equal(area.data[syncPrefix + first.device].salt, undefined);
  assert.match(area.data[syncPrefix + second.device].salt, /^[\w+/=]+$/);
  assert.deepEqual(await syncBrowser(area, newcomer), [edited]);
});

test('a failed migration leaves the old backup intact and saves merged records locally', async () => {
  const area = storage();
  await seedLegacy(area, first.device, [original]);
  const legacy = await area.get();
  area.set = async () => { throw Error('MAX_WRITE_OPERATIONS quota exceeded'); };
  let saved;
  const sync = { provider: 'browser', password: legacyPassword };
  await assert.rejects(syncBrowser(area, { ...first, sync }, records => { saved = records; }), /配额已满/);
  assert.deepEqual(saved, [original]);
  assert.deepEqual(await area.get(), legacy);
});
