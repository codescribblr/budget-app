# Private deployment backups and recovery

Deployment backups contain customer financial data. This repository is public: **never upload SQL, decrypted archives or restore logs as GitHub Actions artifacts**.

## Storage and keys

The production workflow creates a temporary SQL dump and SHA-256 metadata. At the end of the dump it adds what `pg_dump` leaves out: who may use each table and function, and the policies and triggers on Supabase's own tables that use the app's. It compresses both files, encrypts with AES-256-GCM, and stores the result in Cloud Panel app 19 with an independently verified encrypted replica on web02. The temporary private Supabase bucket remains an optional fallback backend; it is no longer used by production. A separate authenticated download must decrypt and match the original bytes before migrations begin. Any database-status, dump, upload, encryption or verification error stops deployment.

`BACKUP_ENCRYPTION_KEY` is a random 32-byte key encoded as 64 hex characters. GitHub stores it as an Actions secret; it is never a public Next.js variable. Keep recovery copies independently of GitHub. The configured recovery locations are the owner's gitignored `.env.backup-recovery` (0600) and web02's `/root/budget-recovery/backup-encryption.env` (0600, parent 0700). Never paste their contents into logs, tickets or source control. Losing every copy loses the backups. Retain old keys until all archives they protect are re-encrypted and verified; merely replacing the secret makes old archives unreadable.

When using the Supabase fallback, the bucket must remain private, accept only `application/octet-stream`, and limit uploads to 50 MiB. The tool accepts at most 48 MiB compressed plaintext and binds each authenticated ciphertext to its exact object path. Do not rename objects. Migration 155 adds a restrictive RLS policy denying both `anon` and `authenticated` access to this bucket, even if other permissive policies exist. Only trusted service-role operations should access it.

Production objects: `production/<run>-<attempt>-<commit>.tar.gz.enc`.
Preserved historical objects: `legacy/<original-artifact-name>.zip.enc`.
Synthetic CI checks: `verification/<run>-<attempt>.zip.enc` (contain no customer data).

Cloud Panel owns the current retention policy and keeps opaque ciphertext on its private volume plus web02. The encryption key stays outside panel/app environment configuration. Inspect storage and replica health monthly. Retain at least the latest five verified production backups, all backups inside the release rollback window, and incident-recovery copies. After a successful recovery rehearsal, archives older than 90 days can be removed through privileged storage administration. Historical copies are initially preserved rather than automatically expired. Configure an independent encrypted off-provider copy before treating this as complete Supabase disaster recovery.

## Verification and retrieval

Use a trusted shell with `BACKUP_STORAGE_BACKEND=cloud-panel`, `CLOUD_BACKUP_URL=https://cloud.jrwdev.com`, `CLOUD_BACKUP_APP_ID=19`, `CLOUD_BACKUP_TOKEN` and `BACKUP_ENCRYPTION_KEY` securely loaded into the environment. The Supabase fallback instead needs `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Node 24 and Python 3 suffice; no npm install is needed.

```bash
node --test scripts/private-backup.test.mjs
python3 scripts/private-backup-test.py
TEST_DATABASE_URL='postgresql://postgres:<password>@127.0.0.1:5432/budget_release_test?sslmode=disable' python3 scripts/test-database-restore.py
node scripts/private-backup.mjs list production
node scripts/private-backup.mjs list legacy
umask 077
node scripts/private-backup.mjs download 'production/<exact-object>.tar.gz.enc' /private/path/backup.archive
python3 scripts/extract-private-backup.py /private/path/backup.archive /private/path/extracted
```

`test-database-restore.py` needs an empty local Postgres 17 database and its tools. It builds the whole app from every migration, puts a made-up row in the tables, and runs the same backup and restore scripts as production. Then it checks that every table, row, policy, trigger, function and permission is the same as before. Supabase's own schemas are stand-ins in that test. **Verify Private Backups** runs it for every pull request that changes a migration or one of these scripts.

Extraction accepts only one flat SQL/metadata pair, rejects links/traversal/extra files, limits expansion and verifies the SQL checksum. Download and extraction refuse to overwrite existing files. Clean up decrypted files after use. GitHub's **Verify Private Backups** workflow performs encryption failure tests, safe extraction tests, migration-check error tests, and a synthetic storage upload/download without reading production SQL.

## Production restore

A database restore is a separate, manual operation: it can discard valid transactions written after the backup. Prefer application rollback when the current schema remains compatible. To rehearse with a real backup, extract it as above and restore it into a disposable copy of the Supabase project: set `SUPABASE_DB_URL` to that copy and run `python3 scripts/restore-database.py /private/path/extracted/backup.sql`. An empty project isn't enough, because the records belong to logins and the tables use the write pause in `budget_ops`. Checksum verification alone is not a restore rehearsal.

1. Identify the exact private object and a compatible application release; arrange a write-maintenance window.
2. Run **Rollback Database** on `main`, enter the object path and the exact confirmation `RESTORE PRODUCTION`.
3. The `production-recovery` GitHub environment requires the owner's approval and permits only `main`.
4. The job runs `scripts/restore-private-backup.sh`. It checks private storage, decrypts and authenticates the archive, validates the SQL checksum, and restores it in one transaction, so either all of it happens or none of it:
   - Everything in the `public` schema moves aside, including what a newer release added. The schema itself and everything outside it stay, such as logins, files and the write pause in `budget_ops`.
   - The tables, rows, functions, policies and triggers come back from the backup.
   - Somebody who deleted their login after the backup was made is handled as described under "Logins aren't in the backup" below.
   - Every new table and function is closed to everybody, then gets the permissions the backup lists. Without this step Supabase would open them all to the public API.
   - The policies on `storage.objects` and `realtime.messages` and the trigger on `auth.users` that use the app's tables come back.

   After that, the old copy is removed in small steps. If that part is interrupted, the restore itself is done. The old copy stays in the `budget_replaced` schema, which the API can't open, until `scripts/restore/remove-old.sql` or the next restore removes it.

   If a step fails, nothing changes. The log names the step and the database's error code. Saved records and SQL are never shown.
5. Verify financial totals and integrations, and read any notes in the log, before reopening writes. The workflow never changes the application release automatically.

`scripts/restore-supabase.sh` runs the same all-or-nothing restore by hand, from a plain SQL file such as `scripts/backup-supabase.sh` makes ([guide](../BACKUP_GUIDE.md)). It doesn't check where the file came from or ask for the owner's approval, so use the workflow for production.

## Scope and limitations

A restore covers the `public` schema with its data, RLS policies and permissions, and the outside policies and triggers that use it. It needs the existing Supabase project and can't recreate one. Everything restored belongs to the database login that runs it. The policy that protects the deployment backups in `storage.objects` doesn't use the app's tables, so a restore doesn't touch it.

- **Logins aren't in the backup.** If somebody deleted their login after it was made, the budgets they owned and what was about them, such as their keys, chats and alerts, don't come back. What they added to somebody else's budget does. For that, a login with only an ID stays in `auth.users`. It has no email or password, so nobody can sign in with it. The log says how many logins this was about. Somebody who signed up after it was made keeps their login and loses their budgets.
- **Older backups don't list permissions.** Their SQL has no line that starts with `-- Budget app: permissions`. A restore of one keeps the permissions, outside policies and trigger that the live database has at that moment. A table or function that only the backup has is opened to the server alone, and the log names it so you can check who else needs it. If an outside policy uses something the backup doesn't have, the restore stops.
- **Anything else outside `public` that uses the app's tables**, such as a view in another schema, stops the restore, because it would be lost. The log names it.
- **A restore is one large change.** It needs about 2,700 of the locks Postgres has room for, and a small Supabase database has roughly 5,000. If it stops with error 53200, raise `max_locks_per_transaction` in the Supabase project first.

Security remediation preserves each historical GitHub artifact in encrypted private storage, verifies its downloaded bytes and SQL checksum, then deletes the public artifact. Removal prevents future downloads from GitHub; it cannot revoke copies previously downloaded. Assess any incident follow-up separately using available access evidence.


## Cloud Panel storage

Set repository variables `BACKUP_STORAGE_BACKEND=cloud-panel`, `CLOUD_BACKUP_URL=https://cloud.jrwdev.com` and `CLOUD_BACKUP_APP_ID` to the budget production app. Set `CLOUD_BACKUP_TOKEN` as a secret containing an expiring app/environment-scoped credential with only `backup:read` and `backup:write`. Keep `BACKUP_ENCRYPTION_KEY` and its recovery copies unchanged. The encryption key is never sent to Cloud Panel.

The deployment, verification and reviewed recovery workflows select this backend through the same client. Cloud Panel uploads independently download and authenticate the archive, confirm its ciphertext and plaintext digests, submit a verification receipt and wait for a second encrypted copy on web02. Failure to confirm that replica stops the backup gate. Supabase Storage remains an explicit fallback backend for portability; selecting Cloud Panel requires no Supabase Storage credentials. The database dump still uses the existing Supabase database while application hosting is migrated separately.

When moving existing archives, preserve their object paths and ciphertext. Download and authenticate each original, validate the SQL archive against its metadata, import it into Cloud Panel, independently download/decrypt/validate the new copy, and wait for its server replica before deleting the Supabase copy. `BackupStorage.importEncrypted` supports that operation without changing the recovery key or format. Keep a private verification ledger; never put SQL dumps, recovery keys or credentials into GitHub artifacts.

A provider change does not remove the `production-recovery` reviewer requirement or permit automatic database restoration. Rotate the scoped backup credential before its expiry. Cloud Panel retention preserves legacy incident archives, at least five verified production recovery points and 90 days of ordinary backups; verification objects expire after seven days.

## Completed storage transfer

On November 6, 2026 (local time), all 17 historical archives and two newer recovery archives were copied as unchanged ciphertext to Cloud Panel, authenticated after independent download, extracted with matching SQL checksums, and verified against their web02 replicas before the temporary Supabase originals were deleted. A fresh production dump was then stored and verified directly through Cloud Panel. The two temporary synthetic verification objects were also removed. There are no public `db-backup` GitHub artifacts remaining. Private verification ledgers are retained in `/root/budget-recovery/` on web02. The backup-only credential expires November 6, 2027 and must be rotated before then. The two encrypted copies use separate hosts under the same infrastructure account; they are not protection against loss of that entire account.
