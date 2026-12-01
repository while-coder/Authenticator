import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountId, normalizeAccount } from '@authenticator/core/otp';
import { syncBrowser, syncPrefix } from '@authenticator/core/browser-sync';

const password = 'example-password-for-testing-only';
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
  const firstCache = new Map();
  const secondCache = new Map();
  await syncBrowser(area, password, { ...first, records: [original] }, firstCache);
  assert.ok(!JSON.stringify(area.data).includes(account.secret));
  assert.ok(!JSON.stringify(area.data).includes(account.label));
  assert.deepEqual(await syncBrowser(area, password, second, secondCache), [original]);
  const edited = { ...original, at: 2, device: second.device, account: { ...account, label: 'Updated' } };
  await syncBrowser(area, password, { ...second, records: [edited] }, secondCache);
  assert.deepEqual(await syncBrowser(area, password, { ...first, records: [original] }, firstCache), [edited]);
  const deleted = { id, at: 3, device: first.device, deleted: true };
  await syncBrowser(area, password, { ...first, records: [deleted] }, firstCache);
  assert.deepEqual(await syncBrowser(area, password, { ...second, records: [edited] }, secondCache), [deleted]);
});

test('incomplete ciphertext and a wrong password leave browser storage untouched', async () => {
  const area = storage();
  await syncBrowser(area, password, { ...first, records: [original] }, new Map());
  const snapshot = await area.get();
  await assert.rejects(syncBrowser(area, 'different-password', second, new Map()), /密码不匹配/);
  assert.deepEqual(await area.get(), snapshot);
  delete area.data[syncPrefix + first.device + '.0'];
  await assert.rejects(syncBrowser(area, password, second, new Map()), /稍后重试/);
  assert.equal(Object.hasOwn(area.data, syncPrefix + second.device), false);
});

test('multi-item vaults fit per-item quota and round-trip', async () => {
  const area = storage();
  const records = Array.from({ length: 45 }, (_, index) => ({
    ...original, id: index.toString(16).padStart(64, '0'),
    account: { ...account, label: '测'.repeat(170) + index },
  }));
  await syncBrowser(area, password, { ...first, records }, new Map());
  assert.ok(area.data[syncPrefix + first.device].count > 1);
  for (const [key, value] of Object.entries(area.data)) {
    assert.ok(Buffer.byteLength(key + JSON.stringify(value)) < 8192);
  }
  assert.deepEqual(await syncBrowser(area, password, second, new Map()), records);
});
