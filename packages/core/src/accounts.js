import { accountId } from './otp.js';
import { nextTimestamp } from './vault.js';

export async function prepareAccountImport({ device, records }, accounts) {
  const imported = await Promise.all(accounts.map(async account => ({ id: await accountId(account), account })));
  const known = new Map(records.filter(record => !record.deleted).map(({ id, account }) => [id, account]));
  const additions = [];
  const duplicates = [];
  let at = nextTimestamp(records);

  for (const { id, account } of imported) {
    const existing = known.get(id);
    if (existing) {
      duplicates.push(existing);
      continue;
    }
    known.set(id, account);
    additions.push({ id, at: at++, device, deleted: false, account });
  }
  return { additions, duplicates };
}
