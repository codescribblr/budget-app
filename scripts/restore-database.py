#!/usr/bin/env python3
"""Put the app's own schema back from a checked backup.sql, all or nothing.

A backup lists the whole database, including things Supabase owns that this login can't
replace. Only the app's schema is restored, together with its permissions and the policies
and triggers on Supabase's tables that use it.
"""
import importlib.util, os, re, subprocess, sys, tempfile
from bisect import bisect
from pathlib import Path

STEPS = Path(__file__).with_name('restore')
MARKER = b'-- Budget app: permissions, and policies and triggers outside the app\n'  # backup-with-metadata.sh writes it.
LOGIN_LINK = re.compile(rb'    (ADD CONSTRAINT .* FOREIGN KEY \((.+)\) REFERENCES auth\.users\(id\).*);\n')
HEADER = re.compile(rb'-- (?:Data for )?Name: (.*); Type: ([A-Z ]+); Schema: (.*); Owner: .*\n')
REASONS = {
    '23503': 'A saved record points at something that is not in the backup.',
    '42501': 'The database login is not allowed to do this step.',
    '53200': 'The database has no room for a change this large. Its max_locks_per_transaction setting has to be higher.',
    '55P03': 'The app was still using the database. Pause it and try again.',
    '40P01': 'The app was still using the database. Pause it and try again.',
    'BR001': 'The restore would have lost something. See the notes above.',
}


def split(source, app, logins, extra):
    """Copy the app's part of the dump to app, its links to logins to logins, and what the backup saved after it to extra. Returns where each part starts."""
    keep, kind, copying, complete, number, parts = False, None, False, False, 0, []
    target, held, table = app, b'', b''
    logins.write(b'CREATE TEMP TABLE login_links(records text, person text, link text);\n')

    def write(line):
        nonlocal number
        target.write(line)
        number += 1
    for line in source:
        if target is extra:
            extra.write(line)
            continue
        if copying:  # Rows can hold any text, so nothing in them counts as a part of the dump.
            copying = line != b'\\.\n'
            if keep:
                write(line)
            continue
        if line == MARKER:
            target = extra
            continue
        header = HEADER.fullmatch(line) if held else None
        if header:
            name, kind, schema = (part.decode() for part in header.groups())
            keep = schema == 'public' and kind not in ('ACL', 'DEFAULT ACL', 'PUBLICATION TABLES IN SCHEMA')
            if keep:
                parts.append((number + 1, f'{kind} {name}'))
        if table:  # The second line of a link says where it goes.
            link = LOGIN_LINK.fullmatch(line)
            if link:
                values = (table[len(b'ALTER TABLE ONLY '):-1], link[2], link[1])
                logins.write(b"INSERT INTO pg_temp.login_links VALUES ('" + b"', '".join(value.replace(b"'", b"''") for value in values) + b"');\n")
            else:
                write(table)
                write(line)
            table = b''
            continue
        if keep and kind == 'FK CONSTRAINT' and line.startswith(b'ALTER TABLE ONLY '):
            table = line
            continue
        if keep and held:
            write(held)
        held = line if line == b'--\n' else b''
        if held:
            continue
        # Before the first part are the settings, and DROPs that the empty schema doesn't need.
        settings = kind is None and line.startswith((b'SET ', b'SELECT pg_catalog.set_config('))
        if keep or settings or line.startswith((b'\\restrict ', b'\\unrestrict ')):
            write(line)
        copying = kind == 'TABLE DATA' and line.startswith(b'COPY ') and line.endswith(b' FROM stdin;\n')
        complete = complete or line == b'-- PostgreSQL database dump complete\n'
    if not complete or not any(part.startswith('TABLE ') for _, part in parts):
        raise ValueError('Not a complete backup of the app')
    return parts


def psql(env, *arguments):
    # VERBOSITY=sqlstate keeps saved records out of errors. Even so, only our own notes and the error code are shown.
    result = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate', *arguments], capture_output=True, text=True, errors='replace', env=env)
    for line in result.stdout.splitlines():
        if line.startswith('NOTE: '):
            print(line[6:])
    return result


def restore(backup, env):
    with tempfile.TemporaryDirectory() as directory:
        app, logins, extra = (Path(directory) / name for name in ('app.sql', 'login-links.sql', 'saved.sql'))
        with open(backup, 'rb') as source, app.open('wb') as one, logins.open('wb') as two, extra.open('wb') as three:
            parts = split(source, one, two, three)
        # A restore that was cut off after it finished can have left the old copy behind.
        if psql(env, '--file', str(STEPS / 'remove-old.sql')).returncode:
            raise RuntimeError('Restore did not start, so nothing was changed. The database could not be reached, or what an earlier restore replaced could not be removed.')
        files = [STEPS / 'describe.sql', STEPS / 'move-aside.sql', app, logins, STEPS / 'gone-logins.sql', STEPS / 'close.sql', extra if extra.stat().st_size else STEPS / 'keep-live.sql']
        result = psql(env, '--single-transaction', *(part for file in files for part in ('--file', str(file))), '--command', "NOTIFY pgrst, 'reload schema'")
    if not result.returncode:
        print('The app\'s tables, rows, functions and permissions are back as they were in the backup')
        if psql(env, '--file', str(STEPS / 'remove-old.sql')).returncode:
            print('What it replaced is still in the budget_replaced schema, which the app can\'t open. Remove it with scripts/restore/remove-old.sql')
        return
    error = re.search(r'/([a-z-]+)\.sql:(\d+): ERROR:\s+([0-9A-Z]{5})', result.stderr)
    if not error:
        raise RuntimeError('Restore stopped without an answer from the database, most likely because the connection was lost. It is all or nothing, so check which of the two it was before trying again.')
    step, line, code = error.groups()
    place = parts[max(bisect(parts, (int(line), '~')) - 1, 0)][1] if step == 'app' else step
    raise RuntimeError(f'Restore failed at "{place}" with database error {code}, so nothing was changed. {REASONS.get(code, "")}'.rstrip())


def main():
    spec = importlib.util.spec_from_file_location('pg_config', Path(__file__).with_name('pg-with-url.py'))
    pg = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pg)
    restore(sys.argv[1], pg.connection_env(os.environ.get('SUPABASE_DB_URL', '')))


if __name__ == '__main__':
    sys.dont_write_bytecode = True
    try:
        main()
    except RuntimeError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
    except Exception:
        # Anything else could quote the backup or the connection.
        print('Restore did not start, so nothing was changed: the backup or the database settings could not be read', file=sys.stderr)
        sys.exit(1)
