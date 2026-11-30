# WEB-R03 candidate: atomic payroll draft writes

Status: independent development branch. The UI still calls the existing writer. Do not apply this migration or promote this branch to production.

- The new RPC replaces a single organization/month draft and its rows in one transaction. A current revision and request ID are required, or a null revision only when the draft does not exist. A retry of the most recent identical successful request is idempotent. Closed drafts, empty payloads, duplicate staff, and rows from other organizations are rejected. New header columns are additive.
- The legacy build can still read written drafts; **its direct writer is not compatible with the new concurrency guarantee**. Before cutover, disable all existing direct payroll-draft writers, including already-open browser tabs, and test that non-RPC writes cannot bypass this guard. Confirm that all actors used by automation or administrative workflows are covered before changing grants. If rolled back to a legacy UI, keep writes disabled until a compatible writer is restored.
- Run SQL with the full isolated Supabase migration history and real test users with owner, delegated payroll viewer, and employee roles. Included PostgreSQL fixture proves representative transaction and identity assertions but is not a full environment security or browser check.
- Integrate the atomic adapter only after confirming the revision reaches the client, a retry preserves the same request ID for the same payload, and conflict reload does not erase inputs. Do not silently fall back to legacy delete/reinsert if the RPC is unavailable.
- Separately verify the server-side closeout readiness path reads expected payroll lines, not only the draft header, and remains safe against stale snapshots. The RPC alone does not change that readiness path.
- Preserve historical closed snapshots and test mixed-version rollback with writes paused; cached policy and daily rate changes are outside this candidate.
