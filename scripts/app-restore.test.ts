import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BACKUP_DATA_TYPES, contentsOf, filterBackupDataByTypes, planRestore, type BackupDataType } from "../src/lib/backup-data-types";
import { budgetThen, budgetNow, type Row, type Tables } from "./made-up-budget";

// Restores made-up budgets through the app's own routes, against a real local database.
// scripts/test-app-restore.py builds that database and runs this. Without it, this is skipped.
const { APP_RESTORE_DATABASE: DATABASE, APP_RESTORE_API: API, APP_RESTORE_SECRET: SECRET = "" } = process.env;

const BUDGET = 1;
const ME = "00000000-0000-4000-8000-000000000001"; // Owns the budget, and has a row in every table.
const EDITOR = "00000000-0000-4000-8000-000000000002";
const VIEWER = "00000000-0000-4000-8000-000000000003";
const KEY = "jbk_test_made_up_key_for_a_local_test";
const who = vi.hoisted(() => ({ is: "00000000-0000-4000-8000-000000000001" }));

const signed = (claims: object) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
};
const person = () => {
  const token = signed({ role: "authenticated", sub: who.is });
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, token, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
  client.auth.getUser = (async () => ({ data: { user: { id: who.is } }, error: null })) as unknown as typeof client.auth.getUser;
  return client;
};
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<object>()), createClient: async () => person() }));

const sql = (source: string) => execFileSync("psql", [DATABASE!, "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], { input: source, encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const json = (query: string) => JSON.parse(sql(query));

/** Every row of every table, so anything a failed restore left behind shows up. An API key's own log isn't part of a budget. */
const everything = (): Record<string, Row[]> =>
  Object.fromEntries(
    sql(`SELECT format('SELECT json_build_array(%L, coalesce(json_agg(to_jsonb(t) ORDER BY t::text), ''[]'')) FROM public.%I t;', relname, relname)
      FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname NOT IN ('agent_actions', 'api_keys', 'api_key_usage_log') \\gexec`)
      .split("\n").map((line) => JSON.parse(line)),
  );
const changed = (before: Record<string, Row[]>) => {
  const now = everything();
  return Object.keys(before).filter((table) => JSON.stringify(before[table]) !== JSON.stringify(now[table]));
};

const SETUP = `
SET session_replication_role = replica;
-- Every table's next number is different, so an ID from the wrong table can't look right.
SELECT setval(s.oid, 1000 * row_number() OVER (ORDER BY s.relname)) FROM pg_class s WHERE relnamespace = 'public'::regnamespace AND relkind = 'S';

INSERT INTO auth.users(id, email) VALUES ('${EDITOR}', 'editor@example.invalid'), ('${VIEWER}', 'viewer@example.invalid');
UPDATE budget_accounts SET deleted_at = NULL;
INSERT INTO user_profiles(user_id, default_budget_id) VALUES ('${EDITOR}', 1), ('${VIEWER}', 1);
INSERT INTO account_users(account_id, user_id, role, status) VALUES (1, '${EDITOR}', 'editor', 'active'), (1, '${VIEWER}', 'viewer', 'active');
UPDATE user_subscriptions SET tier = 'premium', status = 'active';

-- More than one of what other records point at, so a link that lands on the wrong one is noticed.
INSERT INTO categories(id, account_id, user_id, name, current_balance) VALUES (2, 1, '${ME}', 'Home', 20), (3, 1, '${ME}', 'Loan payment', 30);
INSERT INTO accounts(id, account_id, user_id, name, balance, account_type) VALUES (2, 1, '${ME}', 'Savings', 200, 'savings');
INSERT INTO credit_cards(id, account_id, user_id, name, credit_limit, available_credit) VALUES (2, 1, '${ME}', 'Card', 500, 400);
INSERT INTO tags(id, account_id, user_id, name) VALUES (2, 1, '${ME}', 'Trip');
INSERT INTO transactions(id, budget_account_id, user_id, date, description, total_amount, transaction_type, account_id) VALUES (2, 1, '${ME}', '2026-02-02', 'Corner shop', 30, 'expense', 2);
INSERT INTO transactions(id, budget_account_id, user_id, date, description, total_amount, transaction_type, credit_card_id) VALUES (3, 1, '${ME}', '2026-02-03', 'Hardware', 12, 'expense', 2);
INSERT INTO transaction_splits(id, transaction_id, category_id, amount) VALUES (2, 2, 1, 10), (3, 2, 2, 20), (4, 3, 2, 12);
INSERT INTO transaction_tags(transaction_id, tag_id, split_id) VALUES (2, 2, 3), (3, 1, NULL);
UPDATE goals SET linked_category_id = 2;
INSERT INTO goals(id, account_id, user_id, name, target_amount, goal_type, purpose, linked_non_cash_asset_id) VALUES (2, 1, '${ME}', 'Retire', 1000, 'asset-linked', 'retirement', 1);
INSERT INTO goals(id, account_id, user_id, name, target_amount, goal_type, purpose, linked_loan_id, funding_category_id) VALUES (3, 1, '${ME}', 'Pay it off', 100, 'debt-paydown', 'debt', 1, 3);
UPDATE automatic_import_setups SET source_config = '{}';
UPDATE queued_imports SET category_suggestion = NULL, tag_ids = '{2}', duplicate_review_exclusions = '{3}', category_review = jsonb_build_object('state', 'reviewed', 'merchant', 'Shop', 'forceImport', true, 'actor', '${ME}',
  'savedAt', '2026-03-05', 'suggestion', NULL, 'patch', '{"date":"2026-03-04","description":"Shop","total_amount":30,"transaction_type":"expense","account_id":2,"credit_card_id":null,"is_historical":false,"tag_ids":[2],"splits":[{"category_id":2,"amount":10,"tag_ids":[1]},{"category_id":3,"amount":20}]}'::jsonb);
UPDATE duplicate_group_reviews SET transaction_ids = '{1,3}';
UPDATE recurring_charge_budgets SET system = 'new';
UPDATE plaid_items SET mappings = '[{"id":"made-up","name":"Bank","kind":"cash","target":2,"cursor":"then"}]';

-- What a restore of this budget must never touch: somebody else's, and another budget.
INSERT INTO notifications(user_id, budget_account_id, notification_type_id, title, message, sent_at) SELECT '${EDITOR}', 1, notification_type_id, 'The editor''s own', 'Hello', now() FROM notifications LIMIT 1;
INSERT INTO ai_conversations(user_id, account_id, title, messages) VALUES ('${EDITOR}', 1, 'The editor''s own', '[]');
INSERT INTO budget_accounts(id, owner_id, name, public_id) VALUES (2, '${EDITOR}', 'Another budget', gen_random_uuid());
INSERT INTO accounts(id, account_id, user_id, name, balance, account_type) VALUES (50, 2, '${EDITOR}', 'Another bank', 5, 'checking');
INSERT INTO categories(id, account_id, user_id, name, current_balance) VALUES (50, 2, '${EDITOR}', 'Another envelope', 5);

CREATE SCHEMA test;
CREATE FUNCTION test.stop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Stopped on purpose at %', TG_TABLE_NAME; END $$;
`;

const stopAt = (table: string, event = "INSERT") => sql(`CREATE TRIGGER a_stop BEFORE ${event} ON public.${table} FOR EACH ROW EXECUTE FUNCTION test.stop()`);
const letItRun = () => sql(`DO $$ DECLARE t record; BEGIN FOR t IN SELECT tgrelid::regclass AS name FROM pg_trigger WHERE tgname = 'a_stop' LOOP EXECUTE format('DROP TRIGGER a_stop ON %s', t.name); END LOOP; END $$`);

/* eslint-disable @typescript-eslint/no-explicit-any */
type Backup = Record<string, any[]>;
let app: typeof import("../src/lib/backup-utils");
let types: typeof import("../src/lib/backup-data-types");
const save = async () => JSON.parse(JSON.stringify(await app.exportAccountData())) as Backup;
let saved = 0;
const keep = (backup: Backup) => saved || Number(sql(`INSERT INTO user_backups(user_id, account_id, backup_data) VALUES ('${ME}', 1, $backup$${JSON.stringify(backup)}$backup$) RETURNING id`));
const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const post = (body: object) => new Request("http://localhost/restore", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Each way to start a restore. The screen always sends the types it found in the backup. */
const WAYS = {
  "the screen, with everything in the backup": async (backup: Backup) => (await import("../src/app/api/backups/[id]/restore/route")).POST(post({ selectedTypes: types.getTypesPresentInBackup(backup as never) }), params(keep(backup))),
  "a full restore": async (backup: Backup) => (await import("../src/app/api/backups/import/route")).POST(post({ backupData: backup })),
  "an API key": async (backup: Backup) =>
    (await import("../src/app/api/v1/backups/[id]/restore/route")).POST(
      new NextRequest("http://localhost/api/v1/backups/1/restore", { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "X-Confirm-Action": "restore-backup" } }), params(keep(backup)),
    ),
};
const chosen = async (backup: Backup, selectedTypes: string[]) => (await import("../src/app/api/backups/import/route")).POST(post({ backupData: backup, selectedTypes }));

/**
 * A backup with every ID replaced by the record's place in the list, so a budget and its restored copy
 * read the same when every link points at the same record. New records are numbered in the backup's order.
 */
function readable(backup: Backup, inOrder: boolean) {
  const links: Record<string, Record<string, string>> = json(`SELECT json_object_agg(name, columns) FROM (
    SELECT c.conrelid::regclass::text AS name, json_object_agg(a.attname, c.confrelid::regclass::text) AS columns
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.contype = 'f' AND cardinality(c.conkey) = 1 AND c.confrelid::regclass::text !~ '^(auth[.]|budget_accounts|notification_types|global_merchants)' GROUP BY 1) t`);
  const lists = Object.fromEntries(types.BACKUP_DATA_TYPES.filter((type) => type !== "plaid_connections").map((type) =>
    [type, inOrder && typeof backup[type]?.[0]?.id === "number" ? [...backup[type]].sort((a, b) => a.id - b.id) : backup[type] ?? []])) as Backup;
  const place = Object.fromEntries(Object.entries(lists).map(([table, rows]) => [table, new Map(rows.map((row, i) => [row.id, `${table} ${i + 1}`]))]));
  const at = (table: string, id: unknown) => (id == null ? id : place[table].get(id) ?? `a missing ${table}`);
  const all = (table: string, ids: unknown[] | undefined) => ids?.map((id) => at(table, id));
  return Object.fromEntries(Object.entries(lists).map(([table, rows]) => [table, rows.map((row) => {
    const { id: _, revision: __, transactions: ___, imported_transactions: ____, recurring_transactions: _____, ...rest } = row;
    for (const [column, target] of Object.entries(links[table] ?? {})) if (place[target]) rest[column] = at(target, rest[column]);
    if (table === "queued_imports") {
      const { patch, ...review } = rest.category_review ?? {};
      Object.assign(rest, {
        tag_ids: all("tags", rest.tag_ids), duplicate_review_exclusions: all("transactions", rest.duplicate_review_exclusions),
        category_review: patch ? { ...review, patch: { ...patch, account_id: at("accounts", patch.account_id), tag_ids: all("tags", patch.tag_ids),
          splits: patch.splits.map((split: any) => ({ ...split, category_id: at("categories", split.category_id), tag_ids: all("tags", split.tag_ids) })) } } : null,
      });
    }
    if (table === "duplicate_group_reviews") rest.transaction_ids = all("transactions", rest.transaction_ids);
    if (table === "recurring_charges") rest.payments = all("transactions", rest.payments);
    return rest;
  })]));
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** The made-up budget with ids of its own, so that each case can have one. */
const numbered = (tables: Tables, n: number): Tables => {
  const id = (value: number) => (value === 101 ? 101_000 + n : value + n * 10_000);
  const own = (key: string, value: unknown) => typeof value === "string" && UUID.test(value) ? value.slice(0, -4) + n.toString(16).padStart(4, "0")
    : key === "source_identifier" ? `${value}-${n}` : !/(^|_)ids?$|exclusions$/.test(key) ? value : Array.isArray(value) ? value.map(id) : typeof value === "number" ? id(value) : value;
  return Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, own(key, value)])))]));
};
/** Saves these records just as they're written, or changes the ones that are there. */
const put = (tables: Tables, columns: Record<string, string[]>, change = false) => sql(`BEGIN; SET LOCAL session_replication_role = replica; ${Object.entries(tables).flatMap(([table, rows]) => rows.map((row) => {
  const names = Object.keys(row).filter((name) => columns[table].includes(name)), from = `FROM jsonb_populate_record(NULL::public.${table}, $row$${JSON.stringify(row)}$row$::jsonb) p`;
  return change ? `UPDATE public.${table} t SET (${names}) = ROW(${names.map((name) => `p.${name}`)}) ${from} WHERE t.id = p.id;` : `INSERT INTO public.${table}(${names}) SELECT ${names} ${from};`;
})).join("\n")} COMMIT;`);

describe.skipIf(!DATABASE)("restoring a budget inside the app", () => {
  let server: Server;
  beforeAll(async () => {
    // Supabase answers database requests under /rest/v1.
    server = createServer(async (request, response) => {
      const body: Buffer[] = [];
      for await (const part of request) body.push(part);
      const { host: _, connection: __, "content-length": ___, ...headers } = request.headers;
      const answer = await fetch(API + request.url!.replace("/rest/v1", ""), { method: request.method, headers: headers as Record<string, string>, body: body.length ? Buffer.concat(body) : undefined });
      response.writeHead(answer.status, Object.fromEntries([...answer.headers].filter(([name]) => !/^(content-encoding|content-length|transfer-encoding|connection)$/.test(name))));
      response.end(Buffer.from(await answer.arrayBuffer()));
    }).listen(0, "127.0.0.1");
    await new Promise((ready) => server.once("listening", ready));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", signed({ role: "service_role" }));
    vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
    vi.stubEnv("EXTERNAL_API_RATE_LIMIT_PER_MINUTE", "100000");
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
    sql(SETUP);
    const { hashApiKey, getKeyPrefix } = await import("../src/lib/external-api/key-crypto");
    sql(`INSERT INTO api_keys(budget_account_id, created_by, name, key_prefix, key_hash, permissions) VALUES (1, '${ME}', 'Test', '${getKeyPrefix(KEY)}', '${hashApiKey(KEY)}', '["backup:write"]')`);
    app = await import("../src/lib/backup-utils");
    types = await import("../src/lib/backup-data-types");
  });
  afterEach(() => { letItRun(); who.is = ME; });
  afterAll(() => { server?.close(); vi.unstubAllEnvs(); });

  it("the made-up budget has something of every type", async () => {
    const backup = await save();
    // These two have no table of their own. They're kept in the settings.
    expect(types.BACKUP_DATA_TYPES.filter((type) => !backup[type]?.length)).toEqual(["income_settings", "pre_tax_deductions"]);
  });

  describe.each(Object.entries(WAYS))("with %s", (_, restore) => {
    it("brings everything back, with every link to the same record", async () => {
      const backup = await save();
      sql(`UPDATE plaid_items SET mappings = jsonb_set(mappings, '{0,cursor}', '"now"')`);
      const response = await restore(backup);
      expect([response.status, await response.json()]).toEqual([200, expect.anything()]);
      const today = new Date().toISOString().slice(0, 10), older = (b: Backup) => ({ ...b, net_worth_snapshots: b.net_worth_snapshots.filter((row) => row.snapshot_date !== today) }) as Backup;
      expect(readable(older(await save()), true)).toEqual(readable(older(backup), false));
      // The bank goes on from where it was then, so what it sent since comes in again.
      expect(sql("SELECT mappings->0->>'cursor' FROM plaid_items")).toBe("then");
    });

    it("a failure near the end leaves the budget as it was", async () => {
      const backup = await save();
      const id = keep(backup);
      const before = everything();
      stopAt("net_worth_snapshots");
      saved = id;
      const response = await restore(backup);
      saved = 0;
      expect(response.status).toBe(500);
      expect(changed(before).filter((table) => table !== "user_backups")).toEqual([]);
    });
  });

  describe("with only one type picked", () => {
    let columns: Record<string, string[]>;
    beforeAll(() => {
      sql(`SELECT setval(s.oid, 5000000 + 10000 * row_number() OVER (ORDER BY s.relname)) FROM pg_class s WHERE relnamespace = 'public'::regnamespace AND relkind = 'S';
        INSERT INTO notification_types SELECT p.* FROM (SELECT to_jsonb(t) || '{"id": "made_up", "name": "Made up"}' AS r FROM notification_types t LIMIT 1) x, jsonb_populate_record(NULL::notification_types, x.r) p`);
      columns = json("SELECT json_object_agg(t, c) FROM (SELECT table_name AS t, json_agg(column_name) AS c FROM information_schema.columns WHERE table_schema = 'public' GROUP BY 1) x");
    });

    /** The made-up budget once more, with somebody else who owns it. */
    const open = (n: number, tables = budgetThen()) => {
      const then = numbered(tables, n), [{ id: budget, owner_id: owner }] = then.budget_accounts;
      who.is = owner;
      sql(`SET session_replication_role = replica; INSERT INTO auth.users(id, email) VALUES ('${owner}', 'person-${n}@example.invalid'); INSERT INTO user_profiles(user_id, default_budget_id) VALUES ('${owner}', ${budget});
        INSERT INTO account_users(account_id, user_id, role, status) VALUES (${budget}, '${owner}', 'owner', 'active'); INSERT INTO user_subscriptions(user_id, tier, status) VALUES ('${owner}', 'premium', 'active')`);
      put(then, columns);
      return { then, budget };
    };
    const types = Object.keys(budgetThen()).filter((table): table is BackupDataType => (BACKUP_DATA_TYPES as readonly string[]).includes(table));
    it.each(types.map((type, n) => [type, n + 1] as const))("%s: what was changed or deleted since is back, and nothing else changes", async (type, n) => {
      const now = numbered(budgetNow(), n), { then, budget } = open(n);
      const saved = everything(), backup = await save();
      expect(backup.account.id).toBe(budget);
      const since = (table: string) => [now[table].slice(0, then[table].length).filter((row, i) => JSON.stringify(row) !== JSON.stringify(then[table][i])), now[table].slice(then[table].length)];
      put(Object.fromEntries(Object.keys(now).map((table) => [table, since(table)[0]])), columns, true);
      put(Object.fromEntries(Object.keys(now).map((table) => [table, since(table)[1]])), columns);
      sql(`DELETE FROM public.${type} WHERE id = '${then[type].at(-1)!.id}'`);

      const before = everything(), response = await chosen(backup, [type]);
      expect([response.status, await response.json()]).toEqual([200, expect.anything()]);
      const after = everything(), picked = planRestore(contentsOf(backup as never), [type]).types;
      // Where imports come from gets a new number when it comes back, so nobody can take over an address with a made-up file.
      const byId = (table: string, rows: Row[]) => new Map(rows.map(({ revision: _, updated_at: __, id, ...row }) => table === "automatic_import_setups" ? [row.source_identifier, row] : [String(id ?? JSON.stringify(row)), { id, ...row }]));
      const wrong = Object.keys(after).filter((table) => !["budget_resource_versions", "restore_parts", "global_merchant_patterns"].includes(table)).flatMap((table) => {
        const [was, is, old] = [before, after, saved].map((all) => byId(table, all[table]));
        // A picked one is what it was. The rest is what it is, except that a purchase that goes back has only the tags it had then.
        const wanted = new Map([...was, ...(picked.includes(table as BackupDataType) ? [...old].filter(([, row]) => row.account_id === budget || then[table].some(({ id }) => id === row.id)) : [])]);
        if (table === "transaction_tags" && picked.includes("transactions")) wanted.delete(String(now[table].at(-1)!.id));
        return [...new Set([...wanted.keys(), ...is.keys()])].filter((id) => JSON.stringify(wanted.get(id)) !== JSON.stringify(is.get(id)))
          .map((id) => ({ table, should: wanted.get(id), is: is.get(id) }));
      });
      // Every restore also saves what the budget is worth today.
      expect(wrong.filter(({ should, is }) => should || is?.snapshot_date !== new Date().toISOString().slice(0, 10))).toEqual([]);
    });

    /** Adds these from another budget's backup, the way somebody does who read the warning. */
    const added = async (backup: Backup, picked: string[]) => {
      const asked = await chosen(backup, picked);
      expect(asked.status).toBe(409);
      const response = await (await import("../src/app/api/backups/import/route")).POST(post({ backupData: backup, selectedTypes: picked, answer: { seen: (await asked.json()).seen } }));
      expect(response.status).toBe(200);
      return (await response.json()).left;
    };
    it.each((["accounts", "categories", "transactions", "goals", "settings", "merchant_groups", "category_monthly_funding", "net_worth_snapshots", "recurring_charges"] as const).map((type, n) => [type, 101 + 2 * n] as const))("%s from another budget are added, and nothing that's here changes", async (type, n) => {
      open(n);
      const backup = await save(), tables = budgetThen();
      // The same names with other amounts, as in two budgets of one person, and not made at the same moment.
      for (const [table, column] of Object.entries({ accounts: "balance", categories: "current_balance", goals: "monthly_contribution", settings: "value", category_monthly_funding: "funded_amount", net_worth_snapshots: "net_worth", transactions: "total_amount" }))
        tables[table] = tables[table].map((row) => ({ ...row, [column]: 777 }));
      for (const [table, rows] of Object.entries(tables))
        tables[table] = rows.map((row) => typeof row.created_at === "string" ? { ...row, created_at: new Date(Date.parse(row.created_at) + 40 * 86_400_000).toISOString() } : row);
      open(n + 1, tables);
      const { [type]: had, ...before } = everything();
      expect(await added(backup, [type])).toEqual({});
      const after = everything(), plain = (rows: Row[]) => rows.map(({ revision: _, updated_at: __, last_used: ___, ...row }) => JSON.stringify(row));
      const gone = Object.entries({ [type]: had, ...before }).filter(([table]) => !["budget_resource_versions", "restore_parts", "global_merchant_patterns", "recurring_charge_budgets"].includes(table))
        .flatMap(([table, rows]) => { const is = new Set(plain(after[table])); return plain(rows).filter((row) => !is.has(row)).map((row) => `${table} ${row}`); });
      expect(gone).toEqual([]);
      if (["accounts", "categories", "transactions", "goals"].includes(type)) expect(after[type].length).toBe(had.length + backup[type].length);
    });

    it("purchases from another budget come with all of their envelopes or stay out, and can still be added later", async () => {
      open(203);
      const backup = await save(), { budget_accounts, accounts, credit_cards, categories } = budgetThen();
      // Lunch was in this envelope and in one that isn't there.
      const { budget } = open(204, { budget_accounts, accounts, credit_cards, categories: categories.slice(0, 1) });
      const parts = () => json(`SELECT json_agg(json_build_array(description, (SELECT count(*) FROM transaction_splits s WHERE s.transaction_id = t.id), (SELECT count(*) FROM transaction_tags g WHERE g.transaction_id = t.id)) ORDER BY description, id) FROM transactions t WHERE budget_account_id = ${budget}`);
      expect(await added(backup, ["transactions"])).toEqual({ transactions: 2, transaction_tags: 1 });
      expect(parts()).toEqual([["Coffee", 1, 0]]);
      expect(await added(backup, ["transactions", "categories", "tags"])).toEqual({});
      expect(parts()).toEqual([["Coffee", 1, 0], ["Coffee", 1, 0], ["Lunch", 2, 1]]);
      expect(await added(backup, ["transactions"])).toEqual({});
      expect(parts()).toEqual([["Coffee", 1, 0], ["Coffee", 1, 0], ["Lunch", 2, 1]]);
      // Without what they're about, these wouldn't show up.
      const { budget: alone } = open(205, { budget_accounts });
      backup.recurring_charges = [{ search_key: "coffee", name: "Coffee", kind: "subscription", status: "active", rhythm: "monthly", rhythm_sure: true, price: 5, expected_cents: 500, next_date: null, rule: null, because: null, choice: null, own: null, payments: [backup.transactions[0].id] }];
      expect(await added(backup, ["recurring_charges", "merchant_mappings"])).toEqual({ recurring_charges: 1, merchant_mappings: 1 });
      expect(sql(`SELECT (SELECT count(*) FROM recurring_charges WHERE budget_account_id = ${alone}), (SELECT count(*) FROM merchant_mappings WHERE account_id = ${alone})`)).toBe("0|0");
    });

    it("only adds what this budget can have more than one of", async () => {
      const { categories, csv_import_templates, ...tables } = budgetThen(), named = (buffer: string) => open(buffer === "Buffer" ? 206 : 207, {
        ...tables, csv_import_templates: csv_import_templates.map((row) => ({ ...row, target_account_id: null })),
        categories: [...categories, ...[buffer, "Transfer"].map((name, i) => ({ ...categories[0], id: 1290 + i, name, is_system: true, is_buffer: !i }))].map((row, i) => ({ ...row, created_at: new Date(Date.UTC(2026, 3, buffer.length, i)).toISOString() })),
      });
      named("Buffer");
      const backup = await save(), { budget } = named("Rainy days"), once = ["settings", "merchant_groups", "merchant_mappings", "category_monthly_funding", "csv_import_templates"];
      // Somebody else here made these.
      sql(`SET session_replication_role = replica; ${once.map((table) => `UPDATE ${table} SET user_id = '${EDITOR}' WHERE account_id = ${budget}`).join("; ")}`);
      const { categories: had, ...before } = everything();
      expect(await added(backup, once)).toEqual({});
      expect(once.map((table) => everything()[table].length)).toEqual(once.map((table) => before[table].length));
      expect(await added(backup, ["categories"])).toEqual({});
      expect(everything().categories.length).toBe(had.length + categories.length);
    });

    it("a file with only some types adds to a budget, also when there was none of something", async () => {
      open(201, { ...budgetThen(), loans: [], non_cash_assets: [], imported_transactions: [], imported_transaction_links: [], goals: [] });
      const backup = await save(), file = (...picked: BackupDataType[]) => filterBackupDataByTypes(backup as never, picked) as unknown as Backup, mode = (copy: Backup) => planRestore(contentsOf(copy as never)).mode;
      expect([mode(backup), mode(file(...BACKUP_DATA_TYPES)), mode(file("transactions")), mode(file("accounts", "credit_cards", "categories"))]).toEqual(["whole", "whole", "some", "some"]);
      // Purchases go in a file with their envelopes, so that they can come back.
      const some = file("transactions");
      expect(some.transaction_splits).toEqual(backup.transaction_splits);
      expect((await chosen(some, ["transactions"])).status).toBe(200);
      const without = await chosen({ ...some, included_types: some.included_types.filter((type: unknown) => type !== "transaction_splits"), transaction_splits: [] }, ["transactions"]);
      expect([without.status, (await without.json()).error]).toEqual([400, expect.stringContaining("without the envelopes")]);
    });

    it("the oldest backups, which don't say which budget they're from, still put values back", async () => {
      const { then } = open(208), { account: _, ...backup } = await save(), [{ id, current_balance }] = then.categories;
      sql(`UPDATE categories SET current_balance = 777 WHERE id = ${id}`);
      expect(await (await chosen({ ...backup, version: "1.0" } as unknown as Backup, ["categories"])).json()).toEqual({ success: true, left: {} });
      expect(Number(sql(`SELECT current_balance FROM categories WHERE id = ${id}`))).toBe(current_balance);
    });

    it("says what couldn't go back", async () => {
      const { then } = open(202), backup = await save(), goal = then.goals.find((row) => row.linked_category_id)!;
      const purchases = then.transaction_splits.filter((row) => row.category_id === goal.linked_category_id).map((row) => row.transaction_id);
      sql(`DELETE FROM goals WHERE id = ${goal.id}; DELETE FROM categories WHERE id = ${goal.linked_category_id}`);
      expect(await (await chosen(backup, ["goals"])).json()).toEqual({ success: true, left: { goals: 1 } });
      expect(purchases.length).toBeGreaterThan(0);
      expect((await (await chosen(backup, ["transactions"])).json()).left.transactions).toBe(new Set(purchases).size);
      expect(await (await chosen(backup, ["categories", "goals", "transactions"])).json()).toEqual({ success: true, left: {} });
      // What these were about was already gone when the backup was made.
      backup.tag_rules.push({ ...backup.tag_rules[0], id: 1, rule_type: "category", rule_value: "999999" });
      backup.duplicate_group_reviews.push({ ...backup.duplicate_group_reviews[0], id: 1, transaction_ids: [999999] });
      expect(await (await WAYS["a full restore"](backup)).json()).toEqual({ success: true, left: {} });
    });
  });
});
