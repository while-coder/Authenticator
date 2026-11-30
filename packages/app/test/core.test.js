import assert from 'node:assert/strict';
import test from 'node:test';
import { accountId, encodeBase32, parseImport, parseImportFile, totp } from '../src/otp.js';
import { connectGist, syncGist } from '../src/gist.js';
import { deriveKey, mergeRecords, open, randomSalt, seal } from '../src/vault.js';

const encoder = new TextEncoder();
const example = parseImport('otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP').accounts[0];

test('RFC 6238 vectors for all three HMAC algorithms', async () => {
  const raw = '12345678901234567890';
  const variants = [
    ['SHA1', raw, ['94287082', '07081804', '65353130']],
    ['SHA256', raw + '123456789012', ['46119246', '68084774', '77737706']],
    ['SHA512', raw.repeat(3) + '1234', ['90693936', '25091201', '47863826']],
  ];
  for (const [algorithm, key, expected] of variants) {
    const account = { ...example, digits: 8, algorithm, secret: encodeBase32(encoder.encode(key)) };
    assert.deepEqual(await Promise.all([59, 1111111109, 20000000000].map(time => totp(account, time * 1000))), expected);
  }
});

test('standard QR preserves parameters and rejects HOTP', () => {
  const { accounts } = parseImport('otpauth://totp/Example%20Org:alice%40example.com?secret=jbsw%20y3dp%20ehpk%203pxp&algorithm=SHA256&digits=8&period=60');
  assert.deepEqual(accounts, [{
    label: 'alice@example.com', issuer: 'Example Org', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60,
  }]);
  assert.throws(() => parseImport('otpauth://hotp/alice?secret=JBSWY3DPEHPK3PXP'), /TOTP/);
});

test('imports UTF-8 text and JSON account files and rejects invalid entries', () => {
  const uri = 'otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP';
  const second = { label: '测试账号', secret: 'GEZDGNBVGY3TQOJQ', digits: 8, period: 60 };
  assert.deepEqual(parseImportFile('\uFEFF\r\n' + uri + '\r\n').accounts, [example]);
  assert.deepEqual(parseImportFile(JSON.stringify([uri, second])).accounts, [
    example, { ...second, issuer: '', algorithm: 'SHA1' },
  ]);
  assert.throws(() => parseImportFile(uri + '\ninvalid'), /第 2 项/);
  assert.throws(() => parseImportFile('{"accounts":[]}'), /数组/);
  assert.throws(() => parseImportFile('[]'), /没有账号/);
});

test('Google multi-QR import preserves batch coordinates and skips HOTP', () => {
  const field = (tag, value) => [tag, value.length, ...value];
  const entry = type => [
    ...field(10, encoder.encode('12345678901234567890')),
    ...field(18, encoder.encode('alice')),
    ...field(26, encoder.encode('Example')), 32, 1, 40, 1, 48, type,
  ];
  const link = index => {
    const bytes = Uint8Array.from([...field(10, entry(2)), ...field(10, entry(1)), 16, 1, 24, 3, 32, index, 40, 42]);
    return 'otpauth-migration://offline?data=' + encodeURIComponent(Buffer.from(bytes).toString('base64'));
  };
  const result = parseImport(link(1));
  assert.deepEqual(result.batch, { id: '42', size: 3, index: 1 });
  assert.equal(result.skipped, 1);
  assert.equal(result.accounts[0].label, 'alice');
  assert.equal(result.accounts[0].issuer, 'Example');
  assert.throws(() => parseImportFile(link(1)), /迁移码不完整/);
  assert.deepEqual(parseImportFile([link(2), link(0), link(1)].join('\n')), {
    accounts: [result.accounts[0], result.accounts[0], result.accounts[0]], skipped: 3,
  });
});

test('encrypted snapshots reject wrong passwords and file substitution', async () => {
  const salt = randomSalt();
  const [key, wrong] = await Promise.all([deriveKey('example password', salt), deriveKey('other password', salt)]);
  const payload = await seal(key, [example], 'device-a');
  assert.notEqual((await seal(key, [example], 'device-a')).iv, payload.iv);
  assert.doesNotMatch(JSON.stringify(payload), /JBSWY3DPEHPK3PXP|alice/);
  assert.deepEqual(await open(key, payload, 'device-a'), [example]);
  await assert.rejects(open(wrong, payload, 'device-a'));
  await assert.rejects(open(key, payload, 'device-b'));
});

test('Gist merges concurrent device edits and propagates deletions', async t => {
  let remote;
  let uploads = 0;
  const id = 'a'.repeat(32);
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.ok(url.startsWith('https://api.github.com/gists'));
    const data = request.body && JSON.parse(request.body);
    if (request.method === 'POST') {
      assert.equal(data.public, false);
      remote = { id, public: false, files: data.files };
    } else if (request.method === 'PATCH') {
      uploads++;
      assert.equal(Object.keys(data.files).length, 1);
      Object.assign(remote.files, data.files);
    }
    assert.doesNotMatch(JSON.stringify(remote), /JBSWY3DPEHPK3PXP|pretendTOKEN|alice/);
    return Response.json(remote);
  });
  const devices = [crypto.randomUUID(), crypto.randomUUID()];
  const config = { token: 'pretendTOKEN', password: 'shared phrase for tests', id: '' };
  const cacheA = {};
  const cacheB = {};
  const first = { id: await accountId(example), at: 1, device: devices[0], deleted: false, account: example };
  const secondAccount = { ...example, secret: 'MFRGGZDFMZTWQ2LK', label: 'bob' };
  const second = { id: await accountId(secondAccount), at: 1, device: devices[1], deleted: false, account: secondAccount };
  let a = await connectGist(config, { device: devices[0], records: [first], own: [first] }, cacheA);
  let b = await connectGist({ ...config, id }, { device: devices[1], records: [second], own: [second] }, cacheB);
  assert.equal(b.records.length, 2);
  const deleted = { id: first.id, at: 2, device: devices[0], deleted: true };
  a = await syncGist(a.sync, { ...a, records: [deleted], own: [deleted] }, cacheA);
  b = await syncGist(b.sync, b, cacheB);
  assert.deepEqual(a.records, mergeRecords([second, deleted]));
  assert.deepEqual(a.records, b.records);
  assert.equal(uploads, 2);
  await assert.rejects(syncGist({ ...config, id, password: 'incorrect password' }, b, {}), /保险库密码错误/);
  assert.equal(uploads, 2);
});
