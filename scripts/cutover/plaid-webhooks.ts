// Operator utility for existing Plaid Items. Newly created links use NEXT_PUBLIC_APP_URL.
// Run with production environment variables already loaded. No account data is logged.
import { db, pilot } from '../../src/lib/plaid/service';
import { unseal, type Call, type Item } from '../../src/lib/plaid/provider';

const target = 'https://jarback.com';
const previous = [
  'https://everydollarbudget.app',
  'https://budgetapp.jrwdev.com',
  'https://budget-app-one-lime.vercel.app',
];

type Connection = Pick<Item, 'account_id' | 'item_id' | 'access_secret'>;
type Provider = { call: Call; token: string };
type ItemResponse = { item: { item_id: string; webhook: string | null } };

async function connect(row: Connection): Promise<Provider> {
  const p = await pilot(row.account_id);
  if (!p) throw Error('No active Plaid pilot');
  return {
    call: p.call,
    token: unseal<string>(`plaid-item:${row.account_id}:${row.item_id}`, row.access_secret),
  };
}

async function verifyRoute(url: string) {
  // No real data, credentials or signature. A direct 401 is expected from the handler.
  const response = await fetch(url, {
    method: 'POST', body: '{}', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json' },
  });
  await response.body?.cancel();
  if (response.status !== 401) throw Error('New Plaid endpoint is not ready');
}

export async function migrate(
  rows: Connection[],
  apply: boolean,
  open = connect,
  verify = verifyRoute,
) {
  const report = { checked: rows.length, current: 0, pending: 0, updated: 0, unexpected: 0, failed: 0 };
  const verified = new Set<string>();
  for (const row of rows) {
    try {
      if (!Number.isSafeInteger(row.account_id) || row.account_id < 1) throw Error('Invalid budget');
      const path = '/api/webhooks/plaid/' + row.account_id;
      const desired = target + path;
      const { call, token } = await open(row);
      const read = async () => {
        const { item } = await call<ItemResponse>('/item/get', { access_token: token });
        if (!item.item_id || item.item_id !== row.item_id) throw Error('Item identity changed');
        return item.webhook;
      };
      const current = await read();
      if (current === desired) {
        report.current++;
      } else if (!previous.some(origin => current === origin + path)) {
        // An empty webhook may be deliberate. Never enable it or overwrite an unrelated one.
        report.unexpected++;
      } else if (!apply) {
        report.pending++;
      } else {
        if (!verified.has(desired)) {
          await verify(desired);
          verified.add(desired);
        }
        await call('/item/webhook/update', { access_token: token, webhook: desired });
        if (await read() !== desired) throw Error('Plaid did not confirm the new webhook');
        report.updated++;
      }
    } catch {
      // Provider errors can contain sensitive information. Re-run read-only to check
      // for changes that may have completed despite a response timeout.
      report.failed++;
    }
  }
  return report;
}

async function main(args: string[]) {
  if (args.length && (args.length !== 1 || !['--dry-run', '--apply'].includes(args[0]))) {
    throw Error('Expected --dry-run or --apply');
  }
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://yhmexgwdytmyqourkivz.supabase.co' ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY || !/^[a-f\d]{64}$/i.test(process.env.ENCRYPTION_KEY || '')) {
    throw Error('Missing production configuration');
  }
  const { data, error, count } = await db()
    .from('plaid_items')
    .select('account_id,item_id,access_secret', { count: 'exact' })
    .in('lifecycle', ['active', 'paused']);
  if (error || !data || count !== data.length) throw Error('Incomplete Plaid inventory');
  const apply = args[0] === '--apply';
  const report = await migrate(data, apply);
  console.log(JSON.stringify({ apply, ...report }));
  if (report.unexpected || report.failed) process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(() => {
    console.error('Plaid migration stopped. Check arguments, production configuration and inventory.');
    process.exitCode = 1;
  });
}
