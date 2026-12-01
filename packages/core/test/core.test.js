import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareAccountImport } from '@authenticator/core/accounts';
import { accountId, encodeBase32, formatAccountsTxt, parseImport, parseImportFile, totp } from '@authenticator/core/otp';
import { connectGist, syncGist } from '@authenticator/core/gist';
import { pastedImportFiles, readClipboardImages } from '@authenticator/core/import-media';
import { deriveKey, mergeRecords, open, orderedAccounts, randomSalt, seal } from '@authenticator/core/vault';

const encoder = new TextEncoder();
const example = parseImport('otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP').accounts[0];

test('web clipboard accepts copied import files and picks one image per screenshot', async () => {
  const qrFile = new File(['image'], 'QR.PNG');
  const textFile = new File(['accounts'], 'accounts.txt');
  const unsupported = new File(['archive'], 'archive.zip');
  assert.deepEqual(pastedImportFiles({ files: [qrFile, textFile, unsupported], items: [] }), [qrFile, textFile]);
  assert.deepEqual(pastedImportFiles({
    files: [], items: [{ kind: 'file', getAsFile: () => qrFile }],
  }), [qrFile]);
  assert.deepEqual(await readClipboardImages({ read: async () => [
    { types: ['text/plain'] },
    { types: ['image/png', 'image/jpeg'], getType: async type => {
      assert.equal(type, 'image/png');
      return qrFile;
    } },
  ] }), [qrFile]);
});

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

test('account import skips existing and repeated accounts and restores deletions', async () => {
  const restored = { ...example, label: 'restored', secret: 'GEZDGNBVGY3TQOJQ' };
  const newAccount = { ...example, label: 'new', secret: 'MFRGGZDFMZTWQ2LK' };
  const device = crypto.randomUUID();
  const existing = { id: await accountId(example), at: 2, device, deleted: false, account: example };
  const deleted = { id: await accountId(restored), at: Date.now() + 10000, device, deleted: true };
  const inputs = [{ ...example, label: 'duplicate' }, restored, newAccount, { ...newAccount, label: 'repeated' }];
  const result = await prepareAccountImport({ device, records: [existing, deleted] }, inputs);
  assert.deepEqual(result.duplicates, [example, newAccount]);
  assert.deepEqual(result.additions, [
    { ...deleted, at: deleted.at + 1, deleted: false, account: restored },
    { id: await accountId(newAccount), at: deleted.at + 2, device, deleted: false, account: newAccount },
  ]);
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

test('exports TXT links that restore account names and TOTP parameters', () => {
  const accounts = [
    example,
    { ...example, label: '测试:用户/邮箱?x#y', issuer: '服务:研发 & 运维', algorithm: 'SHA512', digits: 8, period: 60 },
    { ...example, label: '个人:账号', issuer: '' },
    { ...example, label: '..', issuer: '' },
  ];
  const text = formatAccountsTxt(accounts);
  assert.equal(text.trimEnd().split('\n').length, accounts.length);
  assert.deepEqual(parseImportFile(text), { accounts, skipped: 0 });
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

test('account array order is preserved when adding, editing, and restoring accounts', () => {
  const [alice, bob, charlie, dan] = ['alice', 'bob', 'charlie', 'dan'].map(label => ({
    id: label, at: 1, deleted: false, account: { ...example, label },
  }));
  const deleted = { id: bob.id, at: 2, deleted: true };
  const initial = [dan, deleted, charlie];
  assert.deepEqual(orderedAccounts(initial), [dan, charlie]);
  const renamed = { ...dan, at: 2, account: { ...dan.account, label: 'Aaron' } };
  const restored = { ...bob, at: 3 };
  assert.deepEqual(mergeRecords(initial, [alice, renamed, restored]), [renamed, charlie, alice, restored]);
});

test('Gist syncs one encrypted file and converges after concurrent edits', async t => {
  let remote;
  let creations = 0;
  let uploads = 0;
  let concurrentReads;
  const id = 'a'.repeat(32);
  const oldBackup = { id: 'e'.repeat(32), public: false, created_at: '2024-01-01', files: { 'authenticator.json': {} } };
  const multifile = {
    id: 'f'.repeat(32), public: false, created_at: '2024-01-01', files: { authenticator: {}, 'another-file': {} },
  };
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.ok(url.startsWith('https://api.github.com/gists'));
    const data = request.body && JSON.parse(request.body);
    const endpoint = new URL(url);
    if (endpoint.searchParams.has('page')) {
      assert.equal(request.method, 'GET');
      if (!remote) return Response.json([oldBackup, multifile]);
      const unrelated = { id: 'b'.repeat(32), public: false, files: {} };
      const newer = { ...remote, id: 'c'.repeat(32), created_at: '2026-02-01' };
      const publicGist = { ...remote, id: 'd'.repeat(32), public: true, created_at: '2025-01-01' };
      return Response.json(endpoint.searchParams.get('page') === '1'
        ? [newer, publicGist, oldBackup, multifile, ...Array(96).fill(unrelated)] : [remote]);
    }
    if (request.method === 'POST') {
      creations++;
      assert.equal(data.public, false);
      assert.deepEqual(Object.keys(data.files), ['authenticator']);
      remote = { id, public: false, created_at: '2026-01-01', files: data.files };
    } else if (request.method === 'PATCH') {
      uploads++;
      assert.deepEqual(Object.keys(data.files), ['authenticator']);
      assert.equal(typeof data.files.authenticator.content, 'string');
      Object.assign(remote.files, data.files);
    } else {
      if (endpoint.pathname === '/gists/' + oldBackup.id) return Response.json(oldBackup);
      if (endpoint.pathname === '/gists/' + multifile.id) return Response.json(multifile);
      assert.equal(endpoint.pathname, '/gists/' + id);
      if (concurrentReads) {
        const response = Response.json(remote);
        const reads = concurrentReads;
        if (++reads.count === 2) {
          concurrentReads = null;
          reads.release();
        }
        await reads.ready;
        return response;
      }
    }
    assert.doesNotMatch(JSON.stringify(remote), /JBSWY3DPEHPK3PXP|pretendTOKEN|alice/);
    return Response.json(remote);
  });
  const devices = [crypto.randomUUID(), crypto.randomUUID()];
  const config = { token: 'pretendTOKEN', password: 'shared phrase for tests', id: '' };
  const cacheA = {};
  const cacheB = {};
  const first = { id: await accountId(example), at: 1, device: devices[0], deleted: false, account: example };
  const duplicateAccount = { ...example, label: 'personal', issuer: 'Other issuer' };
  const duplicate = { id: await accountId(duplicateAccount), at: 0, device: devices[1], deleted: false, account: duplicateAccount };
  const secondAccount = { ...example, secret: 'MFRGGZDFMZTWQ2LK', label: 'bob' };
  const second = { id: await accountId(secondAccount), at: 1, device: devices[1], deleted: false, account: secondAccount };
  let a = await connectGist(config, { device: devices[0], records: [first] }, cacheA);
  const secondState = { device: devices[1], records: [duplicate, second] };
  const manifestName = 'authenticator';
  const original = remote.files[manifestName].content;
  for (const { id } of [oldBackup, multifile]) {
    await assert.rejects(syncGist({ ...config, id }, secondState, cacheB), /仅包含 authenticator 文件/);
  }
  await assert.rejects(connectGist({ ...config, password: 'incorrect password' }, secondState, {}), /保险库密码错误/);
  await assert.rejects(connectGist(config, secondState, cacheB, undefined, () => {
    throw Error('local save failed');
  }), /local save failed/);
  assert.equal(uploads, 0);
  assert.equal(remote.files[manifestName].content, original);
  let b = await connectGist(config, secondState, cacheB, undefined, records => {
    assert.deepEqual(records, [first, second]);
    assert.equal(uploads, 0);
  });
  assert.equal(b.sync.id, id);
  assert.equal(creations, 1);
  assert.deepEqual(b.records, [first, second]);
  assert.deepEqual(Object.keys(remote.files), [manifestName]);
  const backup = await open(cacheB.key, JSON.parse(remote.files[manifestName].content), 'authenticator.gist.v1');
  assert.deepEqual(backup, { records: [first, second] });
  const renamed = { ...first, at: 2, account: { ...first.account, label: 'work', issuer: 'New issuer' } };
  assert.equal(await accountId(renamed.account), first.id);
  a = await syncGist(a.sync, { ...a, records: [renamed] }, cacheA);
  assert.deepEqual(a.records, [renamed, second]);
  b = await syncGist(b.sync, b, cacheB);
  assert.deepEqual(b.records, [renamed, second]);
  b = await syncGist(b.sync, { ...b, records: [second, renamed] }, cacheB);
  assert.deepEqual(b.records, [second, renamed]);
  const deleted = { id: first.id, at: 3, device: devices[0], deleted: true };
  a = await syncGist(a.sync, { ...a, records: [deleted] }, cacheA);
  b = await syncGist(b.sync, b, cacheB);
  assert.deepEqual(a.records, mergeRecords([second, deleted]));
  assert.deepEqual(a.records, b.records);
  assert.equal(uploads, 3);
  await assert.rejects(syncGist({ ...config, id, password: 'incorrect password' }, b, {}), /保险库密码错误/);
  assert.equal(uploads, 3);

  const editedSecond = { ...second, at: 4, account: { ...second.account, label: 'changed on A' } };
  const restoredFirst = { ...first, at: 4, device: devices[1] };
  const { promise: ready, resolve: release } = Promise.withResolvers();
  concurrentReads = { count: 0, ready, release };
  [a, b] = await Promise.all([
    syncGist(a.sync, { ...a, records: [editedSecond, deleted] }, cacheA),
    syncGist(b.sync, { ...b, records: [second, restoredFirst] }, cacheB),
  ]);
  a = await syncGist(a.sync, a, cacheA);
  b = await syncGist(b.sync, b, cacheB);
  a = await syncGist(a.sync, a, cacheA);
  assert.deepEqual(a.records, [editedSecond, restoredFirst]);
  assert.deepEqual(b.records, a.records);
  assert.deepEqual(Object.keys(remote.files), [manifestName]);
});
