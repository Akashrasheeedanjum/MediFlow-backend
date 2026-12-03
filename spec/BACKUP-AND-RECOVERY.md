# Backup and Recovery

How MediFlow's production data is backed up, restored and checked. Only MongoDB holds state: both apps are stateless and can be rebuilt from Git. Nothing here has been run against production yet; the first restore drill is part of [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md).

## 1. What must be protected

One database (the name in `MONGODB_URI`) with every company's catalog, stock ledger, purchases, sales, payments, users, sessions, roles and the append-only audit log. Stock balances are derived from the movements and documents written in the same transaction, so a restore must be of **one consistent point in time**: never restore single collections from different moments.

## 2. Schedule and retention

| Kind                              | Frequency                         | Keep                                          | Why                                                                                 |
| --------------------------------- | --------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------- |
| Continuous / point-in-time (PITR) | Continuous, if the tier offers it | 7 days                                        | Undo an operator mistake or a bad release to the minute. Strongly recommended.      |
| Scheduled snapshots               | Every 6 hours                     | 2 days                                        | Fast restore of recent state.                                                       |
| Daily snapshots                   | Daily                             | 30 days                                       | Usual recovery window.                                                              |
| Weekly snapshots                  | Weekly                            | 12 weeks                                      |                                                                                     |
| Monthly snapshots                 | Monthly                           | 12 months (check local law)                   | Pharmacy sales and purchase records may have legal retention periods; confirm them. |
| On-demand                         | Before every migration / release  | Until the next release is stable, min. 7 days | Rollback point for the release (PRODUCTION-DEPLOYMENT §8).                          |

On Atlas this is the cluster's Cloud Backup policy (available on dedicated tiers; free/shared tiers have little or no backup, so do not run production there). Elsewhere use the platform's snapshot feature or scheduled `mongodump` (§4).

## 3. Storage requirements

- **Off the cluster and in another region** than the primary (Atlas: snapshot distribution / copy to a second region).
- **Encrypted at rest**; access limited to two named people; access is logged.
- **Not deletable by the application's database user** or by the deployment pipeline (separate account/role; object lock or retention lock where available).
- Backups contain personal data (users, customers, IP addresses): same protection as the production database.
- At least one copy that would survive deletion of the cloud project itself (for example, a weekly `mongodump` archive in separate storage owned by another account).

## 4. Taking a manual backup (any MongoDB)

Run from a trusted machine with the database tools, using a read-only backup user. Never paste the URI into tickets or chat; read it from a secret store into the environment.

```sh
mongodump --uri="$BACKUP_URI" --oplog --gzip --archive="mediflow-$(date -u +%Y%m%dT%H%MZ).archive.gz"
sha256sum mediflow-*.archive.gz > checksums.txt
```

`--oplog` makes the dump consistent to one point in time on a replica set. Upload the archive and its checksum to the backup storage (§3), then delete the local copy.

## 5. Restore procedure

Decide first **what** to restore to **which point**, and who approves losing data written after it. Restoring the whole database undoes every sale and stock movement after that point in every company.

1. **Announce and stop writes:** scale the backend to zero (or take it out of the load balancer). The frontend may stay up; it will show "temporarily unavailable".
2. **Restore into a new cluster or a new database first, never over production directly.**
   - Atlas: Backup → choose snapshot or point in time → restore to a _new_ cluster (or a separate restore target).
   - `mongodump` archive: `mongorestore --uri="$RESTORE_URI" --gzip --archive=<file> --oplogReplay --nsFrom='<proddb>.*' --nsTo='<proddb>_restore.*'`
3. **Verify the restored copy** (§6, steps 2–5).
4. **Switch:** point the backend's `MONGODB_URI` at the verified copy (or rename / restore over production during the downtime if a switch is impossible). Keep the old database untouched until the business owner confirms.
5. **Bring the backend up**, check `/api/v1/health/ready`, then run PRODUCTION-CHECKLIST §E.
6. If the backup is older than the current release's migrations, run `pnpm db:migrate` and `pnpm db:seed` before step 5 (they are idempotent and only add what is missing).
7. Record what was restored, to which time, how long it took, and what data was lost.

Sessions in the restored data may be stale: users may need to sign in again. That is expected.

## 6. Recovery verification (also the monthly drill)

Do a full drill before go-live and then monthly, into a throwaway cluster/database that is deleted afterwards. Never point a drill at production.

1. Restore the latest daily snapshot to a new target (time this: it is your real recovery time).
2. Collections present: the restored database lists the same collections as production, plus `schema_migrations` containing every migration id of the running release (0001 to 0011 today).
3. Counts: for a few companies, compare document counts of `products`, `stock_movements`, `sales` and `purchase_orders` with production at the snapshot time (±writes since).
4. Integrity spot check: for one product and batch at one location, the latest `stock_movements` record's `after` buckets equal its `stock_balances` row, and the sum of all its `delta` buckets equals them too.
5. Application check: start a backend (staging configuration, non-production secrets) against the copy; `/health/ready` is 200; sign in as a test account; open products, stock, a sale.
6. Delete the drill target. Write the date, duration and any problem into the operations log.

## 7. Targets to agree with the owner

| Measure                  | Proposal for the MVP                                  |
| ------------------------ | ----------------------------------------------------- |
| RPO (data loss accepted) | ≤ 15 minutes with PITR; ≤ 6 hours with snapshots only |
| RTO (time to restore)    | ≤ 4 hours                                             |

## 8. Not covered here

- No backup or restore has been run against any production system during phase 8.
- Files: none are stored yet (no storage provider). When one is added, its bucket needs its own versioning and backup.
- Logs: kept by the log host according to its retention, not by these backups.
