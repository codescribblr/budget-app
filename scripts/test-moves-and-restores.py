#!/usr/bin/env python3
"""Move accounts between budgets and restore backups, on a disposable LOCAL Postgres only.

It has every table, trigger and permission the app has, and made-up records in two budgets of one person.
"""
import importlib.util, itertools, json, re, subprocess, sys, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('whole', ROOT / 'scripts/test-database-restore.py')
whole = importlib.util.module_from_spec(spec)
spec.loader.exec_module(whole)

# The owner has Personal and Rentals. The partner can edit Personal, and has a budget of their own.
OWNER, PARTNER = (f'00000000-0000-4000-8000-00000000000{n}' for n in (1, 2))
PERSONAL, RENTALS, THEIRS = 1, 2, 3
# Oak checking, its cards, the house, its mortgage and the Repairs envelope move. Home checking and Groceries stay.
OAK = {'accounts': [2], 'cards': [1, 2], 'loans': [1], 'assets': [1], 'envelopes': [3]}
FREE_PLAN = "UPDATE user_subscriptions SET status = 'canceled', tier = 'free'"
# These say what happened, or that a page should look again. The server sends the parts of a backup, and takes away what a refused restore leaves of them.
NOT_RECORDS = {'budget_resource_versions', 'account_moves', 'account_move_rows', 'restore_parts', '_migrations'}
# An undo leaves these: net worth history, tools somebody may be using by now, and when the app last looked for charges.
STAY_AFTER_UNDO = {'net_worth_snapshots', 'user_feature_flags', 'recurring_charge_budgets'}
# What the app sends along with each kind of record that's restored by itself, only to find what it links to.
ALSO_SENT = """
const { BACKUP_DATA_TYPES, typesToFind } = require('./src/lib/backup-data-types.ts');
console.log(JSON.stringify(Object.fromEntries(BACKUP_DATA_TYPES.map((type) => [type, typesToFind({ mode: 'some', types: [type] }, BACKUP_DATA_TYPES)]))));"""
CATALOG = """
SELECT json_object_agg(t.relname, json_build_object(
  'needs', (SELECT coalesce(json_object_agg(a.attname, format_type(a.atttypid, NULL)) FILTER (WHERE a.attnotnull AND NOT a.atthasdef AND a.attidentity = ''), '{}') FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped),
  'numbered', EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'id' AND a.atttypid IN ('bigint'::regtype, 'integer'::regtype)),
  'person', EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'user_id'),
  'links', (SELECT coalesce(json_object_agg(a.attname, p.relname), '{}') FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1] JOIN pg_class p ON p.oid = c.confrelid
    WHERE c.conrelid = t.oid AND c.contype = 'f' AND p.relnamespace = 'public'::regnamespace)))
FROM pg_class t WHERE t.relnamespace = 'public'::regnamespace AND t.relkind = 'r'"""


def without_where(code):
    """The first UPDATE or DELETE in this code that has no WHERE. Supabase refuses one in every request, also inside a function, and a plain Postgres doesn't."""
    code = re.sub(r'--[^\n]*', '', code)
    for found in re.finditer(r'\b(DELETE\s+FROM|UPDATE\s+(?!SET\b)\S+(\s+(AS\s+)?\w+)?\s+SET)\b', code, re.I):
        depth, rest = 0, ''
        for letter in code[found.end():]:
            depth += (letter == '(') - (letter == ')')
            if depth < 0 or (letter == ';' and not depth):
                break
            rest += '' if depth else letter
        if not re.search(r'\bWHERE\b', rest, re.I):
            return code[found.start():found.end() + 60]


def move_id(n):
    return f'00000000-0000-4000-8000-{n:012}'


def app(source, given=''):
    """What the app's own code answers."""
    done = subprocess.run(['node', '--import', 'tsx', '-e', source], cwd=ROOT, text=True, capture_output=True, input=given)
    assert done.returncode == 0, done.stderr[-2000:]
    return json.loads(done.stdout)


class Budgets(whole.Lab):
    also_sent = None

    def __init__(self, part, copied=None):
        super().__init__(f'moves_{part}', copied)
        self.waiting, self.numbers, self.tables = [], itertools.count(10_000 if copied else 100), copied and copied.tables

    def add(self, table, **row):
        """A record for the next save. What it needs and wasn't given is made up."""
        made, about = next(self.numbers), self.tables[table]
        for column, kind in {**about['needs'], **({'id': 'bigint'} if about['numbered'] else {})}.items():
            row.setdefault(column, str(uuid.UUID(int=made)) if kind == 'uuid' else {} if kind == 'jsonb' else [] if kind.endswith('[]')
                else '2026-01-05' if kind == 'date' or kind.startswith('timestamp') else made if kind in ('bigint', 'integer', 'numeric') else f'made up {made}')
        columns = ','.join(row)
        self.waiting.append(f'INSERT INTO {table}({columns}) OVERRIDING SYSTEM VALUE SELECT {columns} FROM json_populate_record(NULL::{table}, $row${json.dumps(row)}$row$);')
        return row.get('id')

    def save(self):
        made = next(self.numbers)
        self.sql('BEGIN;' + ''.join(self.waiting) + f"SELECT setval(format('%I.%I', schemaname, sequencename), {made}) FROM pg_sequences WHERE schemaname = 'public' AND coalesce(last_value, 0) < {made}; COMMIT;")
        self.waiting.clear()
        self.numbers = itertools.count((made // 10_000 + 1) * 10_000)  # The database takes the ones in between.

    def ask(self, call, after='', role='service_role'):
        """What the server is told. With "after", that happens first, and it's all taken back again."""
        if not after:
            return json.loads(self.sql(f'SET ROLE {role}; SELECT {call}'))
        return json.loads(self.sql(f'BEGIN; {after}; SET LOCAL ROLE {role}; SELECT {call}; ROLLBACK').splitlines()[-1])

    def refused(self, source):
        try:
            self.sql(source)
        except AssertionError as error:
            return str(error)
        raise AssertionError(f'This should be refused: {source[:200]}')

    def rows(self):
        """Every record there is, without what changes whenever somebody touches one."""
        found = self.sql(' UNION ALL '.join(f"SELECT json_build_array('{table}', to_jsonb(r) - '{{revision,updated_at}}'::text[]) FROM {table} r" for table in self.tables.keys() - NOT_RECORDS))
        return {json.dumps(json.loads(line), sort_keys=True) for line in found.splitlines()}

    def same(self, before, why, but=()):
        changed = sorted(line for line in before ^ self.rows() if json.loads(line)[0] not in but)
        assert not changed, f'{why}: ' + '\n'.join(('was ' if line in before else 'now ') + line for line in changed[:12])

    # Moves

    def preview(self, picks=OAK, who=OWNER, start=PERSONAL, end=RENTALS, after=''):
        return self.ask(f"preview_account_move('{who}', {start}, {end}, '{json.dumps(picks)}')", after)

    def move(self, n, check=None, picks=OAK, who=OWNER, start=PERSONAL, end=RENTALS, after=''):
        check = check or self.preview(picks, OWNER, start, end)['check']
        return self.ask(f"move_accounts('{who}', '{move_id(n)}', {start}, {end}, '{json.dumps(picks)}', '{check}', NULL, NULL)", after)

    def undo(self, n, only_try=False, who=OWNER, after=''):
        says = self.ask(f"undo_account_move('{who}', '{move_id(n)}', {only_try})", after)
        self.available = says.pop('available', None)
        return says

    # Backups, by kind of record, the way the app makes them

    def backup(self, budget=PERSONAL, who=OWNER):
        kinds = json.loads(self.sql('SELECT json_object_agg(kind, within) FROM backup_tables()'))
        found = self.sql(' UNION ALL '.join("SELECT json_build_array('{}', coalesce(json_agg(to_jsonb(t) ORDER BY t.id), '[]')) FROM {} t WHERE {}".format(
            kind, kind, within.replace('$1', str(budget)).replace('$2', f"'{who}'::uuid")) for kind, within in kinds.items()) + f""" UNION ALL
            SELECT json_build_array('recurring_charges', coalesce(json_agg(to_jsonb(c) - '{{id,budget_account_id,created_at,updated_at}}'::text[] || jsonb_build_object(
              'payments', (SELECT coalesce(jsonb_agg(p.transaction_id ORDER BY p.transaction_id), '[]') FROM recurring_charge_transactions p WHERE p.charge_id = c.id),
              'own', (SELECT to_jsonb(o) - '{{charge_id,user_id,updated_at}}'::text[] FROM recurring_charge_preferences o WHERE o.charge_id = c.id AND o.user_id = '{who}')) ORDER BY c.id), '[]')) FROM recurring_charges c WHERE c.budget_account_id = {budget}""")
        return dict(json.loads(line) for line in found.splitlines())

    def restore(self, saved, into=PERSONAL, who=OWNER, kinds=None, mode=None, keep_from=None, made_in=PERSONAL, made_by=OWNER):
        """Restores it the way the server does. With "kinds" only those are put back, and the rest stays."""
        id, mode, sent = uuid.uuid4(), mode or ('some' if kinds else 'whole'), kinds
        if kinds:
            Budgets.also_sent = Budgets.also_sent or app(ALSO_SENT)
            sent = [kind for kind in saved if kind in kinds or any(kind in self.also_sent[one] for one in kinds)]
        kinds, sent = ([kind for kind in saved if (only is None or kind in only) and (kind != 'recurring_charges' or saved[kind])] for only in (kinds, sent))
        parts = [(kind, part, saved[kind][at:at + 3]) for kind in sent for part, at in enumerate(range(0, len(saved[kind]), 3))]
        came_from = json.loads(self.sql(f"SELECT jsonb_build_object('id', id, 'created_at', created_at, 'created_by', '{made_by}') FROM budget_accounts WHERE id = {made_in}"))
        return json.loads(self.sql('SET ROLE service_role;' + ''.join(
            f"INSERT INTO restore_parts(restore_id, budget_account_id, kind, part, rows) VALUES ('{id}', {into}, '{kind}', {part}, $row${json.dumps(rows)}$row$);" for kind, part, rows in parts)
            + f"SELECT restore_backup('{id}', {into}, '{who}', ARRAY[{','.join(repr(kind) for kind in kinds)}], '{mode}', {sum(len(rows) for _, _, rows in parts)}, '{json.dumps(came_from)}', ARRAY['goals', 'loans'], {f'{keep_from!r}' if keep_from else 'NULL'})"))

    def same_backup(self, saved, why, but=(), budget=PERSONAL, who=OWNER):
        now, wrong = self.backup(budget, who), []
        for kind in saved.keys() - set(but):
            was, is_now = ({json.dumps({name: value for name, value in row.items() if name not in ('revision', 'updated_at')}, sort_keys=True) for row in file[kind]} for file in (saved, now))
            wrong += [f'{kind} was {row}' for row in was - is_now] + [f'{kind} is {row}' for row in is_now - was]
        assert not wrong, f'{why}: {len(wrong)} differ\n' + '\n'.join(sorted(wrong)[:12])


def made_up(db):
    """Two people, their budgets, and records with every kind of link that a move has to look after."""
    db.migrate()
    # The live database's owner is called postgres, and only that name may save which envelope somebody picked for an import.
    db.sql(f"DO $do$ BEGIN EXECUTE replace(pg_get_functiondef('guard_category_metadata'::regproc), '''postgres''', '''postgres'',''{whole.OWNER}'''); END $do$")
    db.tables = json.loads(db.sql(CATALOG))
    db.waiting.append(''.join(f"INSERT INTO auth.users(id, email) VALUES ('{person}', '{n}@example.invalid');" for n, person in enumerate((OWNER, PARTNER))))
    for id, owner, name in ((PERSONAL, OWNER, 'Personal'), (RENTALS, OWNER, 'Rentals'), (THEIRS, PARTNER, 'Theirs')):
        db.add('budget_accounts', id=id, owner_id=owner, name=name)
        db.add('account_users', account_id=id, user_id=owner, role='owner')
    db.add('account_users', account_id=PERSONAL, user_id=PARTNER, role='editor')
    db.add('user_subscriptions', user_id=OWNER, tier='premium', status='active')

    def mine(table, **row):
        return db.add(table, **{'user_id': OWNER, 'account_id': PERSONAL, **row})

    def ours(table, **row):
        return db.add(table, **{'user_id': OWNER, 'budget_account_id': PERSONAL, **row})
    for id, budget, name, balance in ((1, PERSONAL, 'Home checking', 1000), (2, PERSONAL, 'Oak checking', 500.10), (3, RENTALS, 'Elm checking', 20), (4, THEIRS, 'Not theirs', 7)):
        mine('accounts', id=id, account_id=budget, name=name, balance=balance, account_type='checking', include_in_totals=True)
    mine('credit_cards', id=1, name='Oak card', current_balance=75.25, credit_limit=1000, available_credit=924.75, include_in_totals=True)
    mine('credit_cards', id=2, name='Overpaid card', current_balance=-20, credit_limit=1000, available_credit=1020, include_in_totals=True)
    db.add('non_cash_assets', id=1, account_id=PERSONAL, name='Oak house', asset_type='real_estate', current_value=200000, updated_at='2026-01-02')
    mine('loans', id=1, name='Oak mortgage', balance=150000.55, include_in_net_worth=True, linked_non_cash_asset_id=1)
    db.add('income_streams', id=1, account_id=PERSONAL, name='Oak rent', annual_income=24000, linked_non_cash_asset_id=1)
    for id, budget, name, balance, monthly, system in ((1, PERSONAL, 'Transfer', 0, 0, True), (2, PERSONAL, 'Groceries', 300, 400, False), (3, PERSONAL, 'Repairs', 200.10, 50, False), (4, RENTALS, 'Transfer', 0, 0, True), (5, RENTALS, ' repairs ', 5, 5, False)):
        mine('categories', id=id, account_id=budget, name=name, current_balance=balance, monthly_amount=monthly, is_system=system)

    for id, budget, name in ((1, PERSONAL, 'Hardware Barn'), (2, RENTALS, 'Water Co'), (3, PERSONAL, 'Water co'), (4, PERSONAL, 'HARDWARE BARN')):
        mine('merchant_groups', id=id, account_id=budget, display_name=name)
    for group, pattern in ((1, 'BARN 12'), (1, 'BARN 99'), (3, 'WATER')):
        mine('merchant_mappings', merchant_group_id=group, pattern=pattern, normalized_pattern=pattern)
    # The partner added the first one.
    for id, date, description, amount, account, card, merchant, person in ((1, '2026-03-01', 'BARN 12', 10, 2, None, 1, PARTNER), (2, '2026-03-02', 'WATER', 30, 2, None, 3, OWNER), (3, '2026-03-03', 'BARN 12', 5, 1, None, 1, OWNER),
            (4, '2026-03-04', 'Cash repair', 8, None, None, None, OWNER), (5, '2026-03-05', 'Card payment', 9, None, 1, None, OWNER), (6, '2026-03-06', 'Market', 40, 1, None, None, OWNER)):
        ours('transactions', id=id, date=date, description=description, total_amount=amount, account_id=account, credit_card_id=card, merchant_group_id=merchant, user_id=person)
    for id, (purchase, envelope, amount) in enumerate(((1, 3, 10), (2, 3, 20), (2, 2, 10), (3, 3, 5), (4, 3, 8), (5, 1, 9), (6, 2, 40)), 1):
        db.add('transaction_splits', id=id, transaction_id=purchase, category_id=envelope, amount=amount)
    mine('merchant_category_rules', merchant_group_id=1, category_id=3, usage_count=4)
    mine('merchant_category_rules', merchant_group_id=4, category_id=3, usage_count=9)
    mine('pending_checks', id=1, type='expense', description='Fence', amount=25)
    mine('tags', id=1, name='oak')
    mine('tags', id=2, name='water')
    mine('tag_rules', tag_id=1, rule_type='category', rule_value='3')
    # One of these is on one part of the second purchase, and the other on both.
    for purchase, part, tag in ((1, None, 1), (6, None, 1), (2, 2, 1), (2, 2, 2), (2, 3, 2)):
        db.add('transaction_tags', transaction_id=purchase, split_id=part, tag_id=tag)
    db.add('ai_categorization_history', user_id=OWNER, transaction_id=2, suggested_category_id=2)
    db.add('ai_categorization_history', user_id=OWNER, transaction_id=3, suggested_category_id=3)
    mine('goals', id=1, name='New roof', goal_type='account-linked', linked_account_id=2)
    mine('goals', id=2, name='Pay off Oak', goal_type='debt-paydown', purpose='debt', linked_loan_id=1, funding_category_id=2)
    db.waiting.append('UPDATE accounts SET linked_goal_id = 1 WHERE id = 2;')

    ours('recurring_transactions', id=1, merchant_group_id=3, merchant_name='Water', frequency='monthly', transaction_type='expense', category_id=2, account_id=2)
    # Both of these are in Repairs. The first has no account, and the other one's account stays.
    for id, name, account in ((2, 'Gutters', None), (3, 'Lawn', 1)):
        ours('recurring_transactions', id=id, merchant_group_id=1, merchant_name=name, frequency='monthly', transaction_type='expense', category_id=3, account_id=account)
    for purchase in (2, 6):
        db.add('recurring_transaction_matches', recurring_transaction_id=1, transaction_id=purchase)
    for id, name in ((1, 'Water'), (2, 'Hardware')):
        db.add('recurring_charges', id=id, budget_account_id=PERSONAL, search_key=name, name=name, kind='bill', status='active', rhythm='monthly', price='fixed')
    for charge, purchase in ((1, 2), (2, 1), (2, 3)):
        db.add('recurring_charge_transactions', charge_id=charge, transaction_id=purchase)
    db.add('recurring_charge_budgets', budget_account_id=PERSONAL, system='new')
    # The owner got an alert about the water bill.
    ours('recurring_charge_messages', id=1)
    db.add('recurring_charge_alerts', user_id=OWNER, charge_id=1, type='upcoming', message_id=1)

    # Two addresses for emailed statements and an old bank connection, none of them for one account. All that the first address and the bank brought in was for Oak checking.
    for id, kind, name in ((1, 'manual', None), (2, 'email', 'Oak statements'), (3, 'email', 'All statements'), (4, 'archived', 'Old bank')):
        mine('automatic_import_setups', id=id, source_type=kind, source_identifier=f'setup-{id}@example.invalid' if kind == 'email' else f'{kind}-{id}', integration_name=name, is_active=kind != 'archived', source_config=None if name == 'Oak statements' else {}, created_by=OWNER)
    for id, budget, hash in ((1, PERSONAL, 'a'), (2, PERSONAL, 'b'), (3, RENTALS, 'b'), (4, PERSONAL, 'c')):
        mine('imported_transactions', id=id, account_id=budget, hash=hash)
    for imported, purchase in ((1, 1), (2, 2), (4, 6)):
        db.add('imported_transaction_links', imported_transaction_id=imported, transaction_id=purchase)
    for setup, hash, status, batch, account, purchase in ((1, 'a', 'imported', 'x', 2, 1), (1, 'c', 'imported', 'x', 1, 6), (1, 'w', 'pending', 'y', 1, None), (2, 'e', 'rejected', 'z', 2, None), (3, 'f', 'rejected', 'z', 2, None), (3, 'g', 'rejected', 'z', 1, None),
            (4, 'h', 'imported', 'v', 2, None), (4, 'i', 'imported', 'v', None, None)):
        db.add('queued_imports', account_id=PERSONAL, import_setup_id=setup, hash=hash, status=status, source_batch_id=batch, target_account_id=account, imported_transaction_id=purchase, transaction_type='expense')
    # The partner saved how Oak checking's files look.
    mine('csv_import_templates', id=1, user_id=PARTNER, fingerprint='oak', target_account_id=2)
    db.add('plaid_pilots', account_id=PERSONAL, owner_id=OWNER)
    db.add('plaid_items', account_id=PERSONAL, institution='First Example Bank', lifecycle='active', mappings=[{'remote': 'r1', 'kind': 'account', 'target': 1, 'cursor': 'c1'}, {'remote': 'r2', 'kind': 'account', 'target': 2, 'cursor': 'c1'}])

    for budget, tool, on in ((PERSONAL, 'loans', True), (PERSONAL, 'goals', True), (PERSONAL, 'tags', True), (PERSONAL, 'ai_chat', True), (RENTALS, 'loans', False)):
        mine('user_feature_flags', account_id=budget, feature_name=tool, enabled=on)
    for purchases in ([1, 2], [1, 3]):
        db.add('duplicate_group_reviews', budget_account_id=PERSONAL, transaction_ids=purchases)
    for account, purchase in ((2, 1), (1, 3)):
        ours('account_balance_audit', account_id=account, transaction_id=purchase, change_type='manual_edit')
    ours('asset_value_audit', asset_id=1, change_type='manual_edit')
    for envelope in (3, 2):
        mine('category_monthly_funding', category_id=envelope)
    # An AI app checked one of the accounts.
    action = db.add('agent_actions', budget_account_id=PERSONAL, app_name='Made-up app', tool='check_account')
    for kind, record, by in (('bank_account', 2, action), ('loan', 1, None), ('bank_account', 1, None)):
        db.add('account_checks', budget_account_id=PERSONAL, kind=kind, record_id=record, action_id=by, topic='balance', result='skip')
    db.add('net_worth_snapshots', budget_account_id=PERSONAL, snapshot_date='2026-01-04', total_accounts=1500, total_credit_cards=75, total_loans=150000, total_assets=200000, net_worth=51425)
    db.waiting.append(f"INSERT INTO transaction_category_evidence(transaction_id, account_id, signature, source, session_id, actor) SELECT id, {PERSONAL}, transaction_category_signature(id), 'reviewed', 'made up', user_id FROM transactions;")
    db.save()


def tagged(db, purchases='1, 2, 6'):
    """Which tags these purchases have, and on which part of them."""
    return db.sql(f"""SELECT string_agg(says, ', ' ORDER BY says COLLATE "C") FROM (SELECT concat_ws(' ', x.transaction_id, coalesce(btrim(c.name), 'all'), g.name) || ':' || g.account_id AS says FROM transaction_tags x JOIN tags g ON g.id = x.tag_id
      LEFT JOIN transaction_splits s ON s.id = x.split_id LEFT JOIN categories c ON c.id = s.category_id WHERE x.transaction_id IN ({purchases})) t""")


def signed_in(person=OWNER):
    return f"""SELECT set_config('request.jwt.claim.sub', '{person}', true), set_config('request.jwt.claims', '{{"sub": "{person}", "role": "authenticated"}}', true)"""


def save_again(budget, purchase, person=OWNER):
    """Saving a purchase in the app, with the same envelopes and amounts."""
    return f"""{signed_in(person)}; SELECT save_transaction_command({budget}, {purchase}, (SELECT revision FROM transactions WHERE id = {purchase}), (SELECT jsonb_build_object('splits', jsonb_agg(jsonb_build_object('category_id', category_id, 'amount', amount) ORDER BY id))
        FROM transaction_splits WHERE transaction_id = {purchase}), false, gen_random_uuid())"""


def moves(db):
    first, seen = db.rows(), db.preview()
    db.same(first, 'A preview changes nothing')

    def totals(what):
        return [seen[side][when][what] for side in ('from', 'to') for when in ('before', 'after')]
    assert totals('netWorth') == [51424.30, 1000, 20, 50444.30] and totals('available') == [899.75, 675, 15, 239.75], seen
    assert seen['transactions'] == 4 and seen['already'] == 1 and seen['copies'] == {'to': ['Groceries'], 'from': ['Repairs']} and seen['sameNames'] == ['Repairs'] and seen['tools'] == ['goals', 'loans', 'tags'], seen
    assert seen['banks'] == [{'name': 'First Example Bank', 'accounts': ['Oak checking'], 'left': 1}] and {(end['kind'], end['name']) for end in seen['looseEnds']} == {('envelopes', 'Groceries'), ('accounts', 'Home checking'), ('income', 'Oak rent')}, seen
    addresses = [{'name': 'Oak statements', 'moved': True}, {'name': 'All statements', 'moved': False}]
    assert seen['emails'] == addresses == db.preview({'accounts': [2]})['emails'], seen
    assert db.preview(after=FREE_PLAN)['tools'] == ['tags'], 'without Premium, a move turns on only what anybody can'
    for answer in (db.preview(who=PARTNER), db.preview(end=THEIRS), db.preview(end=PERSONAL), db.move(1, seen['check'], who=PARTNER)):
        assert answer == {'problem': 'budget'}, answer
    assert db.preview({'accounts': [1, 4]}) == db.preview({'envelopes': [1]}) == {'problem': 'gone'} and db.preview({}) == {'problem': 'nothing'}
    assert db.preview({'accounts': [1]}) == {'problem': 'waiting', 'waiting': [{'name': 'Home checking', 'count': 1}]}, 'imports that wait for review come first'
    assert db.move(1, 'not what they saw') == {'problem': 'changed'}
    # A table that's added later and ties the two budgets together stops a move, though nothing in it knows about that table.
    db.as_owner('CREATE TABLE added_later(id bigserial PRIMARY KEY, account_id bigint REFERENCES budget_accounts(id), bank bigint REFERENCES accounts(id)); INSERT INTO added_later(account_id, bank) VALUES (1, 2)')
    assert db.move(1, seen['check'])['problem'] == db.preview()['problem'] == 'unsafe'
    db.as_owner('DROP TABLE added_later')
    db.same(first, 'A refused move changes nothing')
    assert db.sql('SELECT count(*) FROM account_moves') == '0'

    done = db.move(1, seen['check'])
    assert done == {name: value for name, value in seen.items() if name != 'looseEnds'}, 'the move is what the preview said'
    after = db.rows()
    assert db.move(1, seen['check']) == {**done, 'again': True} and db.move(1, seen['check'], {'accounts': [1]}) == {'problem': 'another'}
    db.same(after, 'Asking again changes nothing')

    def where(table, budget='account_id', what='id'):
        return db.sql(f"SELECT string_agg({what} || ':' || {budget}, ' ' ORDER BY id) FROM {table}")
    assert where('accounts') == '1:1 2:2 3:2 4:3' and where('credit_cards') == where('goals') == '1:2 2:2' and where('loans') == where('non_cash_assets') == '1:2'
    assert where('transactions', 'budget_account_id') == '1:2 2:2 3:1 4:2 5:2 6:1' and where('recurring_charges', 'budget_account_id') == '1:2 2:1' and where('account_checks', 'budget_account_id', 'record_id') == '2:2 1:2 1:1'
    assert where('automatic_import_setups', what='coalesce(integration_name, source_type)') == 'manual:1 Oak statements:2 All statements:1 Old bank:2 manual:2 All statements import history:2'
    assert db.sql("SELECT string_agg(r.merchant_name || ' ' || r.budget_account_id || ' ' || c.account_id || ' ' || c.name, ',' ORDER BY r.id) FROM recurring_transactions r JOIN categories c ON c.id = r.category_id") == 'Water 2 2 Groceries,Gutters 2 2 Repairs,Lawn 1 1 Repairs'
    filed = db.sql("SELECT string_agg(t.id || ' ' || c.account_id || ' ' || c.name || ' ' || c.is_archived || ' ' || c.current_balance::float, ',' ORDER BY s.id) FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id JOIN categories c ON c.id = s.category_id")
    assert filed == '1 2 Repairs false 200.1,2 2 Repairs false 200.1,2 2 Groceries true 0,3 1 Repairs true 0,4 2 Repairs false 200.1,5 2 Transfer false 0,6 1 Groceries false 300', filed
    assert db.sql("SELECT string_agg(t.id || ' ' || g.account_id || ' ' || g.display_name, ',' ORDER BY t.id) FROM transactions t JOIN merchant_groups g ON g.id = t.merchant_group_id") == '1 2 Hardware Barn,2 2 Water Co,3 1 Hardware Barn', "a merchant it has already isn't made again"
    assert db.sql("SELECT string_agg(r.account_id || ' ' || g.account_id || ' ' || r.usage_count, ',') FROM merchant_category_rules r JOIN merchant_groups g ON g.id = r.merchant_group_id") == '2 2 9', 'two merchants that become one keep the rule that was used most'
    assert db.sql("SELECT string_agg(t.id || ' ' || i.account_id || ' ' || i.hash, ',' ORDER BY t.id) FROM imported_transaction_links l JOIN transactions t ON t.id = l.transaction_id JOIN imported_transactions i ON i.id = l.imported_transaction_id") == '1 2 a,2 2 b,6 1 c', 'the same file still adds nothing twice'
    assert tagged(db) == '1 all oak:2, 2 Groceries water:2, 2 Repairs oak:2, 2 Repairs water:2, 6 all oak:1', 'a tag stays on the part it was on'
    assert db.sql('SELECT bool_and(signature = transaction_category_signature(transaction_id)) FROM transaction_category_evidence') == 't'
    assert json.loads(db.sql('SELECT mappings FROM plaid_items')) == [{'remote': 'r1', 'kind': 'account', 'target': 1, 'cursor': 'c1'}, {'remote': 'r2', 'kind': 'account', 'target': None, 'cursor': None, 'excluded': True}]
    assert db.sql('SELECT updated_at::date FROM non_cash_assets') == '2026-01-02', "a move isn't news about what a house is worth"
    assert db.sql("SELECT string_agg(account_id || feature_name, ',' ORDER BY account_id, feature_name) FROM user_feature_flags WHERE enabled") == '1ai_chat,1goals,1loans,1tags,2goals,2loans,2tags'
    assert db.sql(f'SELECT budget_crossings({PERSONAL}, {RENTALS})') == '{}' and db.sql('SELECT count(*) FROM recurring_charge_alerts') == '1'
    # The partner can't open Rentals, so what they added is the owner's there.
    assert db.sql('SELECT string_agg(DISTINCT user_id::text, NULL) FROM (SELECT user_id FROM transactions UNION ALL SELECT user_id FROM csv_import_templates) x') == OWNER

    def worth():
        return db.sql("SELECT string_agg(budget_account_id || ' ' || total_credit_cards::float || ' ' || net_worth::float, ',' ORDER BY budget_account_id) FROM net_worth_snapshots WHERE snapshot_date = (now() AT TIME ZONE 'UTC')::date")
    assert worth() == '1 0 1000,2 75.25 50444.3'
    # What the nightly job saves. More of the bank's money on a card isn't the person's.
    db.sql(f'UPDATE credit_cards SET current_balance = -500 WHERE id = 2; UPDATE accounts SET balance = balance + 1 WHERE id IN (1, 2); SET ROLE service_role; SELECT save_net_worth_today(ARRAY[{PERSONAL}, {RENTALS}])')
    assert worth() == '1 0 1001,2 75.25 50445.3'
    for call in (f"preview_account_move('{OWNER}', 1, 2, '{{}}')", f"move_accounts('{OWNER}', '{OWNER}', 1, 2, '{{}}', '', NULL, NULL)", f"undo_account_move('{OWNER}', '{move_id(1)}')", f"account_move_options('{OWNER}', 1)", 'budget_sums(1)', "move_ids('{}', 'accounts')", 'save_net_worth_today(ARRAY[1])'):
        assert 'permission denied' in db.refused(f'SET ROLE authenticated; SELECT {call}')
    assert 'permission denied' in db.refused('SET ROLE authenticated; SELECT * FROM account_moves')
    print('PASS: accounts move with everything that belongs to them, and nothing counts twice or stays tied together; what a person saw is what happens, once; only the server can do it')


def undoing(db):
    first, seen = db.rows(), db.preview()
    db.move(1, seen['check'])
    after = db.rows()
    assert db.undo(1, only_try=True) == {'undone': True} and db.undo(1, who=PARTNER) == {'problem': 'gone'}
    db.same(after, 'Only trying an undo changes nothing')
    # Money that's set aside in a new envelope there, and the account it's in goes back.
    assert db.undo(1, only_try=True) == {'undone': True}
    usual = db.available
    assert db.undo(1, only_try=True, after=f"INSERT INTO categories(user_id, account_id, name, current_balance) VALUES ('{OWNER}', {RENTALS}, 'New roof', 200)") == {'undone': True}
    assert db.available == {'from': usual['from'], 'to': {side: amount - 200 for side, amount in usual['to'].items()}}, f'{db.available} instead of {usual}'
    db.same(after, 'Asking what an undo would leave changes nothing')
    assert db.undo(1, after="UPDATE accounts SET balance = 501 WHERE id = 2; UPDATE transactions SET description = 'Edited' WHERE id = 4; DELETE FROM credit_cards WHERE id = 2") == {'problem': 'edited', 'edited': {
        'accounts': {'changed': {'count': 1, 'names': ['Oak checking']}}, 'transactions': {'changed': {'count': 1, 'names': ['Edited']}}, 'credit_cards': {'deleted': {'count': 1, 'names': ['Overpaid card']}}}}
    for change in (save_again(RENTALS, 2), 'UPDATE transaction_tags SET split_id = NULL WHERE split_id = 3'):
        assert db.undo(1, after=change) == {'problem': 'edited', 'edited': {'transactions': {'changed': {'count': 1, 'names': ['WATER']}}}}, 'the parts and their tags count too'
    assert db.undo(1, after=f"INSERT INTO transactions(user_id, budget_account_id, date, description, total_amount, account_id) VALUES ('{OWNER}', {RENTALS}, '2026-04-01', 'New there', 1, 2)")['problem'] == 'used', "a new purchase can't be left without its account"
    again = f"INSERT INTO queued_imports SELECT (jsonb_populate_record(q, jsonb_build_object('id', 99999, 'account_id', {PERSONAL}, 'import_setup_id', 1, 'target_account_id', 1, 'status', 'pending', 'imported_transaction_id', NULL))).* FROM queued_imports q WHERE hash = 'a'"
    assert db.undo(1, after=again) == {'undone': True}, 'an import that waits here again is no reason to say no'
    # What somebody did since that's no reason to say no, and what's there after the undo.
    def and_then(change, look):
        says = db.sql(f"BEGIN; {change}; SELECT undo_account_move('{OWNER}', '{move_id(1)}'); {look}; ROLLBACK").splitlines()
        assert json.loads(says[-2])['undone'], says[-2]
        return says[-1]
    def came_in(state, source):
        return f"""INSERT INTO queued_imports SELECT (jsonb_populate_record(q, jsonb_build_object('id', 99998, 'account_id', {RENTALS}, 'import_setup_id', {source}, 'hash', 'new', 'status', '{state}'))).* FROM queued_imports q WHERE hash = 'e'"""
    theirs = "INSERT INTO automatic_import_setups SELECT (jsonb_populate_record(f, '{\"id\": 99996, \"source_identifier\": \"new@example.invalid\"}')).* FROM automatic_import_setups f WHERE id = 2"
    refused = db.undo(1, after=f'{theirs}; {came_in("reviewing", 99996)}')
    assert refused['problem'] == 'used' and refused['links'] == {'queued_imports.target_account_id': 1}, refused
    # Oak statements, number 2, moved along with the account and goes back with it.
    for state, source, home in (('rejected', 99996, f'{RENTALS} nowhere'), ('imported', 99996, f'{RENTALS} nowhere'), ('rejected', 2, f'{PERSONAL} 2')):
        now = and_then(f'{theirs}; {came_in(state, source)}', "SELECT concat_ws(' ', account_id, coalesce(target_account_id::text, 'nowhere')) FROM queued_imports WHERE id = 99998")
        assert now == home, f"an import that's finished isn't waiting for its account: {now}"
    again = "INSERT INTO imported_transactions SELECT (jsonb_populate_record(i, '{\"id\": 99997, \"hash\": \"new\"}')).* FROM imported_transactions i WHERE id = 3; INSERT INTO imported_transaction_links(imported_transaction_id, transaction_id) VALUES (99997, 2)"
    assert and_then(again, 'SELECT count(*) FROM imported_transaction_links WHERE imported_transaction_id = 99997') == '0', 'a file that brought the same purchase in again'
    # An archived Repairs stayed behind for the third purchase. Saving it again keeps it there, and deleting it gives its 5 back.
    deleted = f"{signed_in()}; SELECT save_transaction_command({PERSONAL}, 3, (SELECT revision FROM transactions WHERE id = 3), '{{}}', true, gen_random_uuid())"
    where = f"""SELECT string_agg(concat_ws(' ', c.id, c.current_balance, (SELECT string_agg(s.transaction_id::text, '+' ORDER BY s.transaction_id) FROM transaction_splits s WHERE s.category_id = c.id)), ', ' ORDER BY c.is_archived, c.id)
      FROM categories c WHERE account_id = {PERSONAL} AND name = 'Repairs'"""
    left = db.sql(f"SELECT id FROM categories WHERE account_id = {PERSONAL} AND name = 'Repairs' AND is_archived")
    for change, one, both in ((save_again(PERSONAL, 3), '3 200.10 1+2+3+4', f'3 200.10 1+2+4, {left} 0.00 3'), (deleted, '3 205.10 1+2+4', f'3 200.10 1+2+4, {left} 5.00')):
        assert and_then(change, where) == one, and_then(change, where)
        kept = and_then(f'UPDATE categories SET is_archived = false WHERE id = {left}; {change}', where)
        assert kept == both, f'somebody uses it as an envelope of its own by now: {kept}'
    history = and_then(deleted, f"SELECT string_agg(concat_ws(' ', category_id, old_balance, new_balance), ', ') FROM category_balance_audit WHERE account_id = {PERSONAL}")
    assert history == '3 200.10 205.10', history
    assert and_then(f"UPDATE categories SET is_archived = false, name = 'Sheds' WHERE id = {left}", f'SELECT count(*) FROM categories WHERE id = {left}') == '1', "an envelope that somebody uses by now isn't deleted"
    # A column that's added to the database later has its usual value in what comes back.
    dropped = db.sql("SELECT DISTINCT table_name FROM account_move_rows WHERE how = 'dropped' ORDER BY 1").splitlines()
    assert dropped and and_then(';'.join(f"ALTER TABLE {table} ADD COLUMN later text NOT NULL DEFAULT 'usual'" for table in dropped), f"SELECT min(later) || max(later) FROM {dropped[0]}") == 'usualusual'

    assert db.undo(1) == db.undo(1) == {'undone': True}
    db.same(first, 'An undo puts everything back, and says whose it was', STAY_AFTER_UNDO)
    assert db.sql('SELECT count(*) FROM account_move_rows') == '0'

    # When the partner has left since, what they added stays the owner's.
    db.move(2)
    db.sql(f"DELETE FROM account_users WHERE account_id = {PERSONAL} AND user_id = '{PARTNER}'")
    assert db.undo(2) == {'undone': True} and db.sql(f"SELECT count(*) FROM transactions WHERE user_id = '{PARTNER}'") == '0'
    db.add('account_users', account_id=PERSONAL, user_id=PARTNER, role='editor')
    db.save()

    # Two moves that have nothing to do with each other can be undone in any order. When a later one took an envelope that
    # purchases of the first one need, or moved some of it back, that one goes first.
    first = db.rows()
    db.move(3)
    db.move(4, picks={'checks': [1]})
    assert db.undo(3) == db.undo(4) == {'undone': True}
    db.same(first, 'Two moves can be undone, the older one first', STAY_AFTER_UNDO)
    for n, later in ((5, {'picks': {'envelopes': [2]}}), (7, {'picks': {'accounts': [2]}, 'start': RENTALS, 'end': PERSONAL}), (9, {'picks': {'envelopes': [3]}, 'start': RENTALS, 'end': PERSONAL})):
        db.move(n)
        db.move(n + 1, **later)
        moved = db.rows()
        assert db.undo(n) == db.undo(n, only_try=True) == {'problem': 'later'}, db.undo(n)
        db.same(moved, 'Finding out what is in the way changes nothing')
        used = db.undo(n, after=f"INSERT INTO transactions(user_id, budget_account_id, date, description, total_amount, credit_card_id) VALUES ('{OWNER}', {RENTALS}, '2026-04-01', 'New there', 1, 1)")
        assert used['problem'] in ('used', 'edited'), 'undoing the later one is no help when something else is in the way too'
        assert db.undo(n + 1) == db.undo(n) == {'undone': True}
        db.same(first, 'Both can be undone, the later one first', STAY_AFTER_UNDO)

    # A backup from before the move comes back without what moved. The envelope that's left for old purchases gets a new id then.
    saved = db.backup()
    db.move(0)
    db.restore(app("""
        const { withoutMoved } = require('./src/lib/restore-check.ts');
        const { backup, records } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
        console.log(JSON.stringify(withoutMoved(backup, { records, transactions: [], sources: [2, 4] })))""",
        json.dumps({'backup': saved, 'records': [{'type': kind, 'id': id} for kind, name in (('accounts', 'accounts'), ('credit_cards', 'cards'), ('loans', 'loans'), ('non_cash_assets', 'assets'), ('categories', 'envelopes')) for id in OAK[name]]})))
    assert db.sql("SELECT string_agg(name, ',' ORDER BY id) FROM accounts WHERE account_id = 1") == 'Home checking' and db.sql(f'SELECT budget_crossings({PERSONAL}, {RENTALS})') == '{}'
    assert db.undo(0) == {'undone': True}
    # What was learned from old purchases isn't in a backup, what an old file brought in may be a new record of the same thing, and a bank starts over.
    db.same(first, 'An undo works after a restore', STAY_AFTER_UNDO | {'ai_categorization_history', 'transaction_category_evidence', 'imported_transactions', 'imported_transaction_links', 'duplicate_group_reviews', 'plaid_items'})
    print('PASS: an undo puts everything back, in whatever order, also after a restore, and says no when something changed since')


def there_and_back(db):
    """Somebody tries a second budget, uses both, and wants the first one back the way it was. By then the move can't be undone."""
    def shown():
        """What somebody sees in Personal, without the number that each record has."""
        return db.sql(f"""SELECT 'account', name, balance FROM accounts WHERE account_id = {PERSONAL} UNION ALL SELECT 'card', name, current_balance FROM credit_cards WHERE account_id = {PERSONAL}
          UNION ALL SELECT 'loan', name, balance FROM loans WHERE account_id = {PERSONAL} UNION ALL SELECT 'asset', name, current_value FROM non_cash_assets WHERE account_id = {PERSONAL}
          UNION ALL SELECT 'envelope', name, current_balance FROM categories WHERE account_id = {PERSONAL}
          UNION ALL SELECT 'purchase', concat_ws(' ', t.date, t.description, a.name, c.name, (SELECT string_agg(e.name || ' ' || s.amount, ' + ' ORDER BY e.name, s.amount) FROM transaction_splits s JOIN categories e ON e.id = s.category_id WHERE s.transaction_id = t.id)), t.total_amount
            FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id LEFT JOIN credit_cards c ON c.id = t.credit_card_id WHERE t.budget_account_id = {PERSONAL} ORDER BY 1, 2, 3""")

    def use_both():
        for budget, account in ((PERSONAL, 1), (RENTALS, 2)):
            db.add('transactions', user_id=OWNER, budget_account_id=budget, account_id=account, date='2026-04-01', description='Bought since', total_amount=3)
        db.save()
        db.sql("UPDATE accounts SET balance = balance - 3 WHERE id IN (1, 2); UPDATE categories SET name = name || ' now', current_balance = 1 WHERE id IN (2, 3); UPDATE transactions SET description = 'Edited' WHERE id IN (2, 3)")
    saved, was = db.backup(), shown()
    db.move(0)
    use_both()
    assert db.undo(0, only_try=True)['problem'] == 'edited'
    # Moved back the usual way before the restore, everything still has its number, and with it what isn't in a backup.
    db.move(1, start=RENTALS, end=PERSONAL)
    db.restore(saved)
    db.same_backup(saved, 'Moved back and then restored, a budget is what it was', {'net_worth_snapshots'})
    # With the second budget deleted first, everything comes from the backup.
    db.move(2)
    use_both()
    db.sql(f'UPDATE budget_accounts SET deleted_at = now() WHERE id = {RENTALS}')
    assert db.restore(saved)['left'] == {}
    assert shown() == was, f'{shown()}\ninstead of\n{was}'
    print('PASS: once a second budget was tried and used, a restore makes the first one what it was, after moving back or after deleting the second one')


def one_of_everything(db, person):
    """One more of everything a backup can hold, added by this person, with every link between them, and what only points at those."""
    n = next(db.numbers)

    def mine(table, **row):
        return db.add(table, user_id=person, account_id=PERSONAL, **row)

    def ours(table, **row):
        return db.add(table, user_id=person, budget_account_id=PERSONAL, **row)
    envelope, other = mine('categories', name=f'Envelope {n}', current_balance=5), mine('categories', name=f'Other envelope {n}')
    house = db.add('non_cash_assets', account_id=PERSONAL, asset_type='real_estate', name=f'House {n}')
    store, tag, tag2 = mine('merchant_groups', display_name=f'Store {n}'), mine('tags', name=f'Tag {n}'), mine('tags', name=f'Second tag {n}')
    bank, card, loan = mine('accounts', name=f'Account {n}', account_type='checking', balance=100), mine('credit_cards', name=f'Card {n}', current_balance=3), mine('loans', name=f'Loan {n}', linked_non_cash_asset_id=house)
    layout = mine('csv_import_templates', fingerprint=f'print {n}', target_account_id=bank)
    db.add('income_streams', account_id=PERSONAL, name=f'Rent {n}', linked_non_cash_asset_id=house)
    mine('pending_checks', type='expense')
    mine('settings', key=f'setting {n}')
    mine('category_monthly_funding', category_id=envelope, funded_amount=5)
    mine('merchant_mappings', merchant_group_id=store, pattern=f'store {n}')
    mine('merchant_category_rules', merchant_group_id=store, category_id=envelope)
    mine('merchant_category_rules', pattern=f'word {n}', category_id=other)
    mine('tag_rules', tag_id=tag, rule_type='category', rule_value=str(envelope))
    mine('tag_rules', tag_id=tag2, rule_type='merchant', rule_value='store')
    db.add('ai_conversations', user_id=person, account_id=PERSONAL)
    address = mine('automatic_import_setups', source_type='email', source_identifier=f'setup-{n}@example.invalid', source_config={'email_address': f'setup-{n}@example.invalid'}, created_by=person, csv_mapping_template_id=layout, target_account_id=bank)
    bought, bought2 = ours('transactions', description=f'Purchase {n}', merchant_group_id=store, account_id=bank, date='2026-05-05', total_amount=12.34), ours('transactions', description=f'Purchase {n}', credit_card_id=card, date='2026-05-06', total_amount=12.34)
    parts = [db.add('transaction_splits', transaction_id=purchase, category_id=category, amount=6.17) for purchase, category in itertools.product((bought, bought2), (envelope, other))]
    mine('goals', goal_type='envelope', linked_category_id=envelope)
    goal = mine('goals', goal_type='account-linked', linked_account_id=bank)
    db.waiting.append(f'UPDATE accounts SET linked_goal_id = {goal} WHERE id = {bank};')
    mine('goals', goal_type='asset-linked', purpose='retirement', linked_non_cash_asset_id=house)
    mine('goals', goal_type='debt-paydown', purpose='debt', linked_loan_id=loan, funding_category_id=other)
    bill = ours('recurring_transactions', merchant_group_id=store, frequency='monthly', transaction_type='expense', category_id=envelope, account_id=bank)
    # The first tag is on the whole purchase, and the second one on both of its parts.
    for label, part in ((tag, None), (tag2, parts[0]), (tag2, parts[1])):
        db.add('transaction_tags', transaction_id=bought, split_id=part, tag_id=label)
    db.add('imported_transaction_links', imported_transaction_id=mine('imported_transactions', hash=f'hash {n}'), transaction_id=bought)
    db.add('recurring_transaction_matches', recurring_transaction_id=bill, transaction_id=bought)
    db.add('queued_imports', account_id=PERSONAL, import_setup_id=address, transaction_type='expense', reviewed_by=person, suggested_category_id=envelope, target_account_id=bank, tag_ids=[tag, tag2], duplicate_review_exclusions=[bought])
    db.add('queued_imports', account_id=PERSONAL, import_setup_id=address, transaction_type='expense', imported_transaction_id=bought, csv_mapping_template_id=layout)
    db.add('duplicate_group_reviews', budget_account_id=PERSONAL, reviewed_by=person, transaction_ids=[bought, bought2])
    mine('category_balance_audit', category_id=envelope, change_type='allocation_manual', transaction_id=bought)
    for table, record, id in (('account_balance_audit', 'account_id', bank), ('credit_card_balance_audit', 'credit_card_id', card), ('loan_balance_audit', 'loan_id', loan), ('asset_value_audit', 'asset_id', house)):
        ours(table, **{record: id}, change_type='manual_edit')
    ours('notifications', notification_type_id='import_completed', sent_at='2026-06-01')
    charge = db.add('recurring_charges', budget_account_id=PERSONAL, kind='bill', status='active', rhythm='monthly', price='fixed')
    db.add('recurring_charge_transactions', charge_id=charge, transaction_id=bought)
    db.add('recurring_charge_preferences', charge_id=charge, user_id=person, upcoming=False)
    db.add('envelope_pins', user_id=person, category_id=envelope)
    db.add('ai_categorization_history', user_id=person, transaction_id=bought, suggested_category_id=envelope, user_chosen_category_id=other)
    mine('merchant_recommendations', transaction_id=bought)
    return envelope


def restores(db):
    for person in (OWNER, PARTNER):
        one_of_everything(db, person)
    db.save()
    db.sql(f'SET ROLE service_role; SELECT save_net_worth_today(ARRAY[{PERSONAL}, {RENTALS}])')
    first, saved, rentals, theirs = db.rows(), db.backup(), db.backup(RENTALS), db.backup(who=PARTNER)
    assert not [kind for kind, rows in saved.items() if not rows], 'something of every kind'
    db.restore(saved)
    db.same(first, 'Restoring what is there already changes nothing', {'recurring_charge_budgets', 'plaid_items'})
    # What the bank sent since could be gone now, so it sends everything again. A purchase that's still here isn't added twice.
    assert db.sql("SELECT string_agg((m->>'target') || (m->>'cursor' IS NULL)::text, ',') || (last_success IS NULL AND next_check <= now())::text FROM plaid_items, jsonb_array_elements(mappings) m GROUP BY id") == '1true,2truetrue'

    # Things are deleted, changed, swapped and added. Among the new ones are goals of every type, and an envelope that the assistant's history names.
    # Where imports come from isn't deleted, because an address for emailed statements gets a new number when it comes back.
    everything = ''.join(f"DELETE FROM {table} WHERE user_id = '{PARTNER}';" for table in ['goals', *saved] if db.tables[table]['person'] and table not in ('ai_conversations', 'notifications', 'automatic_import_setups'))
    new = one_of_everything(db, OWNER)
    db.add('goals', user_id=OWNER, account_id=PERSONAL, goal_type='debt-paydown', purpose='debt', linked_credit_card_id=1, funding_category_id=new)
    db.save()
    db.sql(f"""BEGIN; UPDATE ai_categorization_history SET suggested_category_id = NULL, user_chosen_category_id = NULL WHERE user_id = '{PARTNER}'; {everything} UPDATE accounts SET balance = balance + 7, name = 'Changed' WHERE account_id = 1; UPDATE categories SET name = 'Changed', current_balance = 1 WHERE id = 2; UPDATE loans SET balance = 1 WHERE id = 1;
      UPDATE transactions SET total_amount = 99, date = '2020-01-01', account_id = 1 WHERE id IN (1, 2); UPDATE transaction_splits SET category_id = {new} WHERE transaction_id = 3; DELETE FROM transactions WHERE id = 6; DELETE FROM goals WHERE id = 1; DELETE FROM accounts WHERE id = 2;
      UPDATE merchant_groups SET display_name = 'swap' WHERE id = 1; UPDATE merchant_groups SET display_name = 'Hardware Barn' WHERE id = 4; UPDATE merchant_groups SET display_name = 'HARDWARE BARN' WHERE id = 1;
      UPDATE queued_imports SET status = 'rejected', hash = 'changed' WHERE hash = 'w'; UPDATE non_cash_assets SET current_value = 5 WHERE id = 1; DELETE FROM recurring_charges WHERE id = 1; UPDATE recurring_charges SET choice = 'hide' WHERE id = 2;
      UPDATE ai_categorization_history SET suggested_category_id = {new} WHERE transaction_id = 3; COMMIT""")
    db.restore(saved)
    db.same_backup(saved, 'After a restore, everything is what it was')
    assert db.sql('SELECT count(*) || (suggested_category_id IS NULL)::text FROM ai_categorization_history WHERE transaction_id = 3 GROUP BY suggested_category_id') == '1true', "the assistant's history stays, without the envelope that's gone"
    db.same_backup(rentals, 'Nothing in another budget changes', budget=RENTALS)
    # Chats, notifications and which alerts somebody wants are personal, so somebody else's backup leaves them alone.
    db.restore(saved, who=PARTNER)
    db.same_backup(theirs, "The partner's own things stay", who=PARTNER)
    db.same_backup(saved, "And so do the owner's")
    assert db.sql('SELECT count(*) FROM restore_parts') == '0'

    only_some(db, saved)
    # Everything but the tags. Those stay, and one that's only on a part that goes is on the whole purchase.
    db.sql(f'BEGIN; {save_again(PERSONAL, 2)}; UPDATE transaction_splits SET amount = 21 WHERE transaction_id = 2 AND category_id = 3; DELETE FROM transaction_tags WHERE transaction_id = 1; COMMIT')
    db.restore({kind: rows for kind, rows in saved.items() if kind != 'transaction_tags'}, mode='most')
    assert tagged(db) == '2 Groceries water:1, 2 all oak:1, 6 all oak:1', tagged(db)
    # When only the part's envelope is missing from a file, its tags don't end up on the whole purchase.
    db.restore({**saved, 'transaction_splits': [part for part in saved['transaction_splits'] if part['id'] != 2]})
    assert tagged(db) == '1 all oak:1, 2 Groceries water:1, 6 all oak:1', tagged(db)
    db.restore(saved)
    db.same_backup(saved, 'And back again')

    elsewhere(db, saved)
    imports(db, saved)
    refusals(db, saved)
    made_up_files(db, saved)
    two_of_the_same(db)
    print('PASS: a restore makes a budget exactly what it was in one step or changes nothing, also when two people had the same store, and only somebody who can edit it can do that')


def only_some(db, saved):
    """Only some kinds are picked. What's new since the backup stays, and so does everything of another kind."""
    first = db.rows()
    db.sql("""UPDATE accounts SET balance = 1234 WHERE id = 1; UPDATE categories SET current_balance = 4321 WHERE id = 2; UPDATE transactions SET total_amount = 99 WHERE id = 6;
      DELETE FROM transactions WHERE id = 4; UPDATE plaid_items SET mappings = '[{"cursor": "now"}]'""")
    pets = db.add('categories', user_id=OWNER, account_id=PERSONAL, name='Pets', current_balance=5)
    vet = db.add('transactions', user_id=OWNER, budget_account_id=PERSONAL, account_id=1, total_amount=5)
    db.add('transaction_splits', transaction_id=vet, category_id=pets, amount=5)
    db.save()

    def changed(before, after):
        return {(table, row.get('id')) for table, row in map(json.loads, before ^ after) if table != 'net_worth_snapshots'}  # Today's is always up to date.
    later = db.rows()
    assert db.restore(saved, kinds=['categories'])['left'] == {}
    envelopes = db.rows()
    assert changed(later, envelopes) == {('categories', 2)}, changed(later, envelopes)
    db.restore(saved, kinds=['transactions', 'transaction_splits', 'transaction_tags'])
    purchases = db.rows()
    assert changed(envelopes, purchases) == {('transactions', 6), ('transactions', 4), ('transaction_splits', 5)}, changed(envelopes, purchases)
    db.restore(saved, kinds=['accounts'])
    db.sql(f'DELETE FROM transactions WHERE id = {vet}; DELETE FROM categories WHERE id = {pets}')
    db.same(first, 'What was picked is what it was', {'plaid_items', 'transaction_category_evidence', 'global_merchant_patterns'})
    assert db.sql('SELECT mappings FROM plaid_items') == '[{"cursor": "now"}]', "a bank doesn't start over when nothing it sent is gone"

    # The same names in another budget are other things. What's picked is added there, and nothing that's there changes.
    db.sql(f"""INSERT INTO accounts(user_id, account_id, name, account_type, balance) SELECT user_id, {RENTALS}, name, account_type, 777 FROM accounts WHERE account_id = {PERSONAL} AND name NOT IN (SELECT name FROM accounts WHERE account_id = {RENTALS});
      INSERT INTO categories(user_id, account_id, name, current_balance) SELECT user_id, {RENTALS}, name, 777 FROM categories WHERE account_id = {PERSONAL} AND name NOT IN (SELECT name FROM categories WHERE account_id = {RENTALS});
      INSERT INTO settings(user_id, account_id, key, value) SELECT user_id, {RENTALS}, key, '777' FROM settings WHERE account_id = {PERSONAL} ON CONFLICT DO NOTHING;
      UPDATE categories SET created_at = created_at + interval '1 day' WHERE account_id = {RENTALS}""")
    there = db.rows()
    for kind in ('transactions', 'accounts', 'categories', 'settings'):  # First while each name is there once.
        count = f"SELECT count(*) FROM {kind} WHERE {'budget_account_id' if kind == 'transactions' else 'account_id'} = {RENTALS}"
        had = int(db.sql(count))
        left = db.restore(saved, kinds=[kind, 'transaction_splits', 'transaction_tags'] if kind == 'transactions' else [kind], into=RENTALS)['left']
        # The tags aren't there. Two envelopes have the same name, so nobody can tell which one a purchase was in, and then it stays out.
        assert left.keys() == ({'transaction_tags', 'transactions'} if kind == 'transactions' else set()), f'{kind}: {left}'
        gone = {line for line in there - db.rows() if json.loads(line)[0] != 'net_worth_snapshots'}
        assert not gone, f'restoring {kind} from another budget changed ' + '\n'.join(sorted(gone)[:5])
        # There's one of each built-in envelope.
        once = int(db.sql(f"SELECT count(*) FROM categories a JOIN categories b ON b.name = a.name AND b.is_system WHERE a.is_system AND a.account_id = {PERSONAL} AND b.account_id = {RENTALS}")) if kind == 'categories' else 0
        assert kind == 'settings' or int(db.sql(count)) == had + len(saved[kind]) - once - left.get(kind, 0), f'{kind} from another budget are added'


def elsewhere(db, saved):
    """Into another budget everything gets a new id, and the links go along."""
    db.restore(saved, into=RENTALS)
    db.same_backup(saved, 'The budget the backup is from stays as it was')
    assert db.sql(f'SELECT budget_crossings({PERSONAL}, {RENTALS})') == '{}'
    assert db.sql(f"SELECT count(*), bool_and(source_identifier = 'setup-' || id || '@example.invalid' AND source_config->>'email_address' IS NOT DISTINCT FROM CASE WHEN source_config <> '{{}}' THEN source_identifier END) FROM automatic_import_setups WHERE account_id = {RENTALS} AND source_type = 'email'") == '4|t', 'an address for emailed statements goes to the budget that shows it'

    def shape(file):
        """The same file with each id replaced by the place its record has in it."""
        places = {kind: {row['id']: place for place, row in enumerate(rows)} for kind, rows in file.items() if kind != 'recurring_charges'}
        own = {'id', 'revision', 'updated_at', 'user_id', 'created_by', 'reviewed_by'}

        def placed(kind, row):
            links = {column: parent for column, parent in db.tables[kind]['links'].items() if parent != 'budget_accounts'}
            homes = {column for column, parent in db.tables[kind]['links'].items() if parent == 'budget_accounts'}
            row = {name: places[links[name]].get(value, 'missing') if name in links and links[name] in places and value is not None else value for name, value in row.items() if name not in own | homes}
            for column, parent in (('tag_ids', 'tags'), ('duplicate_review_exclusions', 'transactions'), ('transaction_ids', 'transactions'), ('payments', 'transactions')):
                if row.get(column):
                    row[column] = [places[parent].get(id, 'missing') for id in row[column]]
            if row.get('rule_type') == 'category':
                row['rule_value'] = places['categories'].get(int(row['rule_value']), 'missing')
            return {name: value for name, value in row.items() if kind != 'automatic_import_setups' or name not in ('source_identifier', 'source_config')}
        return {kind: [placed(kind, row) for row in rows if kind != 'net_worth_snapshots' or row['snapshot_date'] < '2026-02'] for kind, rows in file.items()}
    was, now = shape(saved), shape(db.backup(RENTALS))
    # An alert that was sent is old news, and it's still in the budget it was about.
    wrong = [(kind, was[kind], now[kind]) for kind in was if was[kind] != now[kind]]
    assert not wrong, f'{[kind for kind, _, _ in wrong]} differ: ' + json.dumps(wrong[0])[:3000]


def imports(db, saved):
    """What somebody decided about an import comes back with the envelopes, account and tags they chose. Here, Rentals has a copy of each."""
    def review(state, **patch):
        return {'state': state, 'merchant': 'Shop', 'forceImport': True, 'actor': 'somebody else', 'savedAt': '2026-03-05', 'suggestion': {'outcome': 'auto', 'categoryId': 2}, 'patch': {
            'total_amount': 30, 'account_id': 2, 'credit_card_id': None, 'tag_ids': [1, 999999], 'splits': [{'category_id': 3, 'amount': 10, 'tag_ids': [1, 999999]}, {'category_id': 2, 'amount': 20}], **patch}}
    lost, nothing = [{'category_id': 3, 'amount': 10}, {'category_id': 999999, 'amount': 20}], {'category_review': None, 'category_suggestion': None, 'suggested_category_id': None, 'tag_ids': None, 'duplicate_review_exclusions': []}
    rows = {'reviewed': {'category_review': review('reviewed'), 'tag_ids': [1, 999999], 'duplicate_review_exclusions': [6, 999999]}, 'skipped': {'category_review': review('skipped', splits=[])},
        'paid by card': {'category_review': review('reviewed', account_id=None, credit_card_id=1)}, 'skipped, without an envelope': {'category_review': review('skipped', splits=lost)},
        'no envelope': {'category_review': review('reviewed', splits=lost)}, 'no account': {'category_review': review('reviewed', account_id=999999)}, 'no card': {'category_review': review('reviewed', credit_card_id=999999)},
        'not a review': {'category_review': {'state': 'reviewed'}}, 'not reviewed': {'suggested_category_id': 3}, 'odd': {'category_review': 'odd', 'category_suggestion': 'odd', 'suggested_category_id': 3},
        'sure': {'suggested_category_id': 2, 'category_suggestion': {'outcome': 'auto', 'automaticBasis': 'ai', 'categoryId': 3, 'ai': {'confidence': 1}}}}
    like = {**saved['queued_imports'][0], **nothing, 'import_setup_id': 1, 'imported_transaction_id': None, 'status': 'pending'}
    file = {**saved, 'queued_imports': [{**like, **row, 'id': 900_000 + n, 'hash': name} for n, (name, row) in enumerate(rows.items())]}
    for budget, kinds in ((PERSONAL, None), (RENTALS, None), (PERSONAL, ['queued_imports'])):
        if kinds:
            # By itself, one that's still waiting stays as it is, and one that somebody took in since doesn't wait again.
            db.sql(f"DELETE FROM queued_imports WHERE account_id = {budget} AND hash <> 'odd'; UPDATE queued_imports SET description = 'Changed since' WHERE account_id = {budget}")
            file['queued_imports'].append({**like, 'id': 900_099, 'hash': 'a'})
        db.restore(file, into=budget, kinds=kinds)
        assert not kinds or db.sql("SELECT string_agg(hash, ',') FROM queued_imports WHERE description = 'Changed since'") == 'odd'
        repairs, groceries, bank, card, tag = (int(db.sql(f"SELECT min(id) FROM {table} WHERE account_id = {budget} AND name = '{name}'")) for table, name in (('categories', 'Repairs'), ('categories', 'Groceries'), ('accounts', 'Oak checking'), ('credit_cards', 'Oak card'), ('tags', 'oak')))
        market = int(db.sql(f"SELECT id FROM transactions WHERE budget_account_id = {budget} AND description = 'Market'"))

        def decided(state, **patch):
            return {'state': state, 'merchant': 'Shop', 'forceImport': True, 'actor': OWNER, 'savedAt': '2026-03-05', 'suggestion': None, 'patch': {
                'total_amount': 30, 'account_id': bank, 'credit_card_id': None, 'tag_ids': [tag], 'splits': [{'category_id': repairs, 'amount': 10, 'tag_ids': [tag]}, {'category_id': groceries, 'amount': 20}], **patch}}
        wanted = {name: dict(nothing) for name in rows} | {'reviewed': {**nothing, 'category_review': decided('reviewed'), 'tag_ids': [tag], 'duplicate_review_exclusions': [market]}}
        wanted['skipped']['category_review'], wanted['paid by card']['category_review'] = decided('skipped', splits=[]), decided('reviewed', account_id=None, credit_card_id=card)
        wanted['skipped, without an envelope']['category_review'] = decided('skipped', splits=[{'category_id': repairs, 'amount': 10}])
        for name in ('not reviewed', 'odd', 'sure'):
            wanted[name]['suggested_category_id'] = repairs
        found = {row['hash']: {column: row[column] for column in nothing} for row in db.backup(budget)['queued_imports']}
        assert found == wanted, f'budget {budget}: ' + '\n'.join(f'{name} is {found.get(name)}, not {wanted[name]}' for name in wanted if found.get(name) != wanted[name])
    db.restore(saved)
    db.restore(saved, into=RENTALS)


def refusals(db, saved):
    first = db.rows()

    def fails(code, what, file=saved, **how):
        said = None
        try:
            said = db.restore(file, **how)
        except AssertionError as error:
            said = str(error)
        assert code in str(said), f'{what}: {said}'
        db.same(first, f'{what}, and changes nothing')
    broken = {**saved, 'loan_balance_audit': saved['loan_balance_audit'] + [{**saved['loan_balance_audit'][0], 'id': 1, 'change_type': 'nonsense'}]}
    fails('loan_balance_audit_change_type_check', 'A record that is wrong stops a restore', broken)
    fails('numeric', 'So does a number that is not one', {**saved, 'transactions': [{**saved['transactions'][0], 'total_amount': 'lots'}, *saved['transactions'][1:]]})
    fails('can edit this budget', 'Somebody from outside is refused', into=RENTALS, who=PARTNER)
    for change, back in (("UPDATE account_users SET role = 'viewer' WHERE user_id = '{0}' AND account_id = 1", "UPDATE account_users SET role = 'editor' WHERE user_id = '{0}' AND account_id = 1"),
            ("UPDATE account_users SET status = 'removed' WHERE user_id = '{0}' AND account_id = 1", "UPDATE account_users SET status = 'active' WHERE user_id = '{0}' AND account_id = 1")):
        db.sql(change.format(PARTNER))
        first = db.rows()
        fails('can edit this budget', 'Somebody who can only look, or was removed, is refused', who=PARTNER)
        db.sql(back.format(PARTNER))
    assert 'missing' in db.refused(f"SET ROLE service_role; SELECT restore_backup('{uuid.uuid4()}', 1, '{OWNER}', ARRAY['transactions'], 'whole', 5, '{{\"id\": 1}}', '{{}}')")
    for source in (f"SELECT restore_backup('{uuid.uuid4()}', 1, '{OWNER}', ARRAY['transactions'], 'whole', 0, '{{\"id\": 1}}', '{{}}')", 'SELECT * FROM backup_tables()', 'SELECT * FROM restore_parts'):
        assert 'permission denied' in db.refused(f'SET ROLE authenticated; {source}')
    # The files hold everything in a budget, so only its owner can open them.
    db.sql(f"INSERT INTO storage.objects(bucket_id, name) SELECT 'backups', budget || '/made up.json' FROM unnest(ARRAY[{PERSONAL}, {RENTALS}, {THEIRS}]) budget; GRANT ALL ON storage.objects TO authenticated")
    for person, theirs in ((OWNER, '1/made up.json,2/made up.json'), (PARTNER, '3/made up.json')):
        assert db.sql(f"SET request.jwt.claim.sub = '{person}'; SET ROLE authenticated; SELECT string_agg(name, ',' ORDER BY name) FROM storage.objects").splitlines()[-1] == theirs


def made_up_files(db, saved):
    """Anybody can edit a file. What it says can't take over an address for emailed statements, or put words in the owner's mouth."""
    address, history = saved['automatic_import_setups'][1], saved['account_balance_audit'][0]
    assert address['source_type'] == 'email', address
    file = {**saved, 'automatic_import_setups': [{**address, 'id': 77, 'source_identifier': 'setup-77@example.invalid'}, *saved['automatic_import_setups']],
        'account_balance_audit': [{**history, 'id': 77, 'user_id': OWNER}, {**history, 'new_balance': 5}, *saved['account_balance_audit'][1:]],
        'transactions': [{**saved['transactions'][0], 'id': 77, 'user_id': OWNER}, *saved['transactions']]}
    db.restore(file, who=PARTNER)
    taken = db.sql(f"SELECT max(id) FROM automatic_import_setups WHERE account_id = {PERSONAL}")
    assert int(taken) > 1000 and db.sql(f"SELECT source_identifier || ' ' || (SELECT count(*) FROM automatic_import_setups WHERE id = 77) FROM automatic_import_setups WHERE id = {taken}") == f'setup-{taken}@example.invalid 0', 'an address that nobody has could be the next one'
    assert json.loads(db.sql(f"SELECT json_object_agg(id, json_build_array(user_id, new_balance)) FROM account_balance_audit WHERE id IN (77, {history['id']})")) == {
        '77': [None, history['new_balance']], str(history['id']): [OWNER, history['new_balance']]}, 'history that only the file knows names nobody'
    assert db.sql('SELECT user_id FROM transactions WHERE id = 77') == PARTNER
    db.restore(saved)
    db.same_backup(saved, 'And back again')


def two_of_the_same(db):
    """Two people had the same store, words, rule, setting and envelope money. One of them left."""
    for person, n in ((OWNER, 1), (PARTNER, 2)):
        store = db.add('merchant_groups', user_id=person, account_id=PERSONAL, display_name='Same store')
        for table, row in (('merchant_mappings', {'merchant_group_id': store, 'pattern': 'same words'}), ('merchant_category_rules', {'merchant_group_id': store, 'category_id': 2}), ('category_monthly_funding', {'category_id': 2, 'month': '2020-02-01', 'funded_amount': 10 * n}),
                ('settings', {'key': 'both', 'value': f'saved by {n}', 'updated_at': f'2026-02-0{n}'}), ('settings', {'key': 'income_scenario_streams', 'value': f'tried by {n}'})):
            db.add(table, user_id=person, account_id=PERSONAL, **row)
        db.add('transactions', id=50 + n, user_id=person, budget_account_id=PERSONAL, merchant_group_id=store, total_amount=n)
    db.save()
    saved, count = db.backup(), db.sql('SELECT count(*), sum(total_amount) FROM transactions WHERE budget_account_id = 1')
    db.sql(f"DELETE FROM account_users WHERE user_id = '{PARTNER}' AND account_id = 1")
    db.restore(saved)
    assert db.sql("SELECT count(*) || ' ' || min(user_id::text) FROM merchant_groups WHERE display_name = 'Same store'") == f'1 {OWNER}'
    assert db.sql("SELECT count(*) FROM transactions t JOIN merchant_groups g ON g.id = t.merchant_group_id WHERE t.id IN (51, 52) AND g.display_name = 'Same store'") == '2', 'every purchase still has its store'
    assert db.sql("SELECT (SELECT count(*) FROM merchant_mappings WHERE pattern = 'same words') + (SELECT count(*) FROM merchant_category_rules r JOIN merchant_groups g ON g.id = r.merchant_group_id WHERE g.display_name = 'Same store')") == '2'
    assert db.sql("SELECT string_agg(funded_amount::float::text, ',') FROM category_monthly_funding WHERE month = '2020-02-01'") == '30', 'what two people put in an envelope is added up'
    assert db.sql("SELECT string_agg(value, ',' ORDER BY key) FROM settings WHERE key IN ('both', 'income_scenario_streams')") == 'saved by 2,tried by 1', "the setting that was saved last stays, and somebody's trial of other income doesn't become the owner's"
    assert db.sql('SELECT count(*), sum(total_amount) FROM transactions WHERE budget_account_id = 1') == count
    assert db.sql(f"SELECT count(*) FROM transactions WHERE budget_account_id = 1 AND user_id = '{PARTNER}'") == '0'

    # Leaving out what moved keeps the net worth history from the day of the move, and without Premium the paid tools stay off.
    db.sql(f"INSERT INTO net_worth_snapshots(budget_account_id, snapshot_date, net_worth) VALUES (1, '2026-03-01', 111); UPDATE net_worth_snapshots SET net_worth = 222 WHERE budget_account_id = 1 AND snapshot_date = '2026-01-04'; {FREE_PLAN}")
    # Whatever way a file says that a tool is on.
    flags = [{**row, 'enabled': 'yes' if row['feature_name'] == 'goals' else row['enabled']} for row in saved['user_feature_flags']]
    db.restore({**saved, 'user_feature_flags': flags}, keep_from='2026-03-01')
    assert db.sql("SELECT string_agg(net_worth::float::text, ',' ORDER BY snapshot_date) FROM net_worth_snapshots WHERE budget_account_id = 1 AND snapshot_date < '2026-04-01'") == '51425,111'
    assert db.sql("SELECT string_agg(feature_name, ',' ORDER BY feature_name) FROM user_feature_flags WHERE account_id = 1 AND enabled") == 'ai_chat,tags'

    # An older or odd file: a record twice, one without an id, empty values that need one now, and a column that's gone.
    db.restore({'categories': [{'id': 5, 'name': 'Twice', 'is_archived': None, 'sort_order': None, 'no_such_thing': 1}, {'id': 5, 'name': 'Twice again'}, {'name': 'No id'}], 'transactions': [{'id': 7, 'description': 'Lunch', 'date': '2026-01-01', 'total_amount': 5, 'merchant_group_id': 999999}],
        'tags': [{'id': 8, 'name': 'food'}], 'transaction_tags': [{'id': n, 'transaction_id': 7, 'tag_id': 8} for n in (1, 2)]}, into=RENTALS, mode='most')
    assert db.sql("SELECT string_agg(name, ',' ORDER BY name) FROM categories WHERE account_id = 2") == 'No id,Twice' and db.sql('SELECT count(*) || (max(merchant_group_id) IS NULL)::text FROM transactions WHERE budget_account_id = 2') == '1true'
    assert db.sql("SELECT count(*) FROM transaction_tags x JOIN tags g ON g.id = x.tag_id WHERE g.account_id = 2 AND x.split_id IS NULL") == '1', 'the same tag twice is one tag'


def made_again(db):
    """What's here is easy to mix up: a bill with another key, a member who left, and records somebody deleted and made again."""
    saved = db.backup()
    # The first bill's purchases went to another store. The second one's are on a newer bill, which also has one of its own.
    db.add('recurring_charges', id=3, budget_account_id=PERSONAL, search_key='Newer', name='Newer', kind='bill', status='active', rhythm='monthly', price='fixed')
    db.add('recurring_charge_transactions', charge_id=3, transaction_id=6)
    db.save()
    db.sql("UPDATE recurring_charges SET search_key = 'Water since', choice = 'hide' WHERE id = 1; UPDATE recurring_charge_transactions SET charge_id = 3 WHERE transaction_id = 3")
    db.restore(saved, kinds=['recurring_charges'])
    assert db.sql("SELECT string_agg(c.id || ' ' || search_key || ' ' || coalesce(choice, '') || (SELECT string_agg(transaction_id::text, '+' ORDER BY transaction_id) FROM recurring_charge_transactions WHERE charge_id = c.id), ', ' ORDER BY c.id) FROM recurring_charges c WHERE budget_account_id = 1") == '1 Water 2, 2 Hardware 1+3, 3 Newer 6'
    assert db.sql('SELECT charge_id FROM recurring_charge_alerts') == '1', 'it still knows which alerts were sent'
    # Now everything it had is on the newer one.
    db.sql('UPDATE recurring_charge_transactions SET charge_id = 3 WHERE transaction_id IN (1, 3); DELETE FROM recurring_charge_transactions WHERE transaction_id = 6')
    db.restore(saved, kinds=['recurring_charges'])
    db.same_backup(saved, 'Every payment is on one bill, and none is left empty', {'net_worth_snapshots'})

    # The partner put something in an envelope and left. It's the owner's now, once.
    for person, amount in ((OWNER, 600), (PARTNER, 50)):
        db.add('category_monthly_funding', user_id=person, account_id=PERSONAL, category_id=2, month='2020-03-01', funded_amount=amount)
        store = db.add('merchant_groups', user_id=person, account_id=PERSONAL, display_name='Fuel stop')
    db.add('merchant_category_rules', user_id=PARTNER, account_id=PERSONAL, merchant_group_id=store, category_id=2)
    db.save()
    saved, funded = db.backup(), "SELECT string_agg(funded_amount::float::text, ',') FROM category_monthly_funding WHERE month = '2020-03-01'"
    db.sql(f"DELETE FROM account_users WHERE user_id = '{PARTNER}' AND account_id = 1")
    for _ in range(2):
        db.restore(saved, kinds=['category_monthly_funding'])
        assert db.sql(funded) == '650', db.sql(funded)
    # Everything but the rules. Two stores become one, and the rule for the one that goes is about the other one now.
    db.restore({kind: rows for kind, rows in saved.items() if kind != 'merchant_category_rules'}, mode='most')
    assert db.sql("SELECT count(*) || ' ' || min(g.user_id::text) FROM merchant_category_rules r JOIN merchant_groups g ON g.id = r.merchant_group_id WHERE g.display_name = 'Fuel stop'") == f'1 {OWNER}'
    db.add('account_users', account_id=PERSONAL, user_id=PARTNER, role='editor')

    # What the owner deleted and made again isn't there twice when the partner restores it, and it's still the owner's.
    again = {'categories': {'name': 'Gifts'}, 'merchant_groups': {'display_name': 'Toy store'}, 'settings': {'key': 'made again', 'value': 'before'}}
    for table, row in again.items():
        db.add(table, id=900, user_id=OWNER, account_id=PERSONAL, **row)
    for table, row in (('merchant_category_rules', {'merchant_group_id': 900, 'category_id': 900}), ('category_monthly_funding', {'category_id': 900, 'month': '2020-04-01', 'funded_amount': 600})):
        db.add(table, id=900, user_id=OWNER, account_id=PERSONAL, **row)
    db.save()
    saved = db.backup()
    db.sql("DELETE FROM categories WHERE id = 900; DELETE FROM merchant_groups WHERE id = 900; UPDATE settings SET id = 901, value = 'since' WHERE id = 900")
    for table, row in (('categories', {'name': 'Gifts'}), ('merchant_groups', {'display_name': 'Toy store'}), ('merchant_category_rules', {'merchant_group_id': 901, 'category_id': 901}), ('category_monthly_funding', {'category_id': 901, 'month': '2020-04-01', 'funded_amount': 80})):
        db.add(table, id=901, user_id=OWNER, account_id=PERSONAL, **row)
    db.save()
    kinds = [*again, 'merchant_category_rules', 'category_monthly_funding']
    db.restore(saved, kinds=kinds, who=PARTNER)
    for table, which in (('categories', "name = 'Gifts'"), ('merchant_groups', "display_name = 'Toy store'"), ('settings', "key = 'made again' AND value = 'before'"), ('merchant_category_rules', 'category_id = 901 AND merchant_group_id = 901'), ('category_monthly_funding', "month = '2020-04-01' AND funded_amount = 600")):
        assert db.sql(f"SELECT string_agg(id || ' ' || user_id, ',') FROM {table} WHERE {which}") == f'901 {OWNER}', table
    assert db.sql("SELECT count(*) FROM category_monthly_funding WHERE month = '2020-04-01'") == '1'
    print("PASS: restoring some kinds works when a bill's key changed, counts funding once after somebody left, and finds what was made again without changing whose it is")


def main(labs):
    first = Budgets('made')
    labs.append(first)
    made_up(first)
    open_to_all = first.sql("SELECT string_agg(relname, ', ') FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity AND relname <> '_migrations'")
    assert not open_to_all, f'Everybody can read these: {open_to_all}'
    code = json.loads(first.sql("SELECT json_object_agg(oid::regprocedure, prosrc) FROM pg_proc WHERE pronamespace = 'public'::regnamespace"))
    refused = {name: found for name, source in code.items() if (found := without_where(source))}
    assert not refused, f'Supabase refuses an UPDATE or DELETE without a WHERE, so these fail there: {refused}'
    parts = [moves, undoing, there_and_back, restores, made_again]
    labs += [Budgets(part.__name__, first) for part in parts]
    with ThreadPoolExecutor() as pool:
        for done in [pool.submit(part, db) for part, db in zip(parts, labs[1:])]:
            done.result()


if __name__ == '__main__':
    labs = []
    try:
        main(labs)
    finally:
        for lab in labs:
            lab.remove()
