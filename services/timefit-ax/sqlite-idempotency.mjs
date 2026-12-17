import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';

const require = createRequire(import.meta.url);
const leaseMs = 60_000;

export function createSqliteIdempotencyStore(path, { now = Date.now } = {}) {
  if (!path || !isAbsolute(path)) throw new Error('timefit_ax_sqlite_path_required');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 2000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS receipt_requests (
      request_id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      owner TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('claimed', 'dispatching', 'succeeded', 'unknown')),
      lease_until INTEGER NOT NULL,
      payload TEXT
    ) STRICT;
  `);

  const find = db.prepare('SELECT * FROM receipt_requests WHERE request_id = ?');
  const register = db.prepare(`
    INSERT INTO receipt_requests (request_id, fingerprint, owner, state, lease_until)
    VALUES (?, ?, ?, 'claimed', ?)
    ON CONFLICT (request_id) DO UPDATE SET owner = excluded.owner, lease_until = excluded.lease_until
    WHERE receipt_requests.state = 'claimed' AND receipt_requests.fingerprint = excluded.fingerprint
  `);
  const dispatch = db.prepare(`
    UPDATE receipt_requests SET state = 'dispatching'
    WHERE request_id = ? AND owner = ? AND state = 'claimed' AND lease_until > ?
  `);
  const complete = db.prepare(`
    UPDATE receipt_requests SET state = 'succeeded', payload = ?
    WHERE request_id = ? AND owner = ? AND state = 'dispatching'
  `);
  const markUnknown = db.prepare(`
    UPDATE receipt_requests SET state = 'unknown'
    WHERE request_id = ? AND owner = ? AND state = 'dispatching'
  `);
  const releaseClaim = db.prepare("DELETE FROM receipt_requests WHERE request_id = ? AND owner = ? AND state = 'claimed'");

  return {
    lookup(requestId) {
      const row = find.get(requestId);
      if (!row) return { state: 'missing' };
      if (row.state === 'succeeded') return { state: 'cached', payload: JSON.parse(row.payload) };
      if (row.state === 'unknown') return { state: 'unknown' };
      if (row.lease_until > now()) return { state: 'pending' };
      // An expired undispatched claim can be retried. A lost dispatch is uncertain.
      return { state: row.state === 'dispatching' ? 'unknown' : 'missing' };
    },
    claim({ requestId, fingerprint }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = find.get(requestId);
        const time = now();
        let result;
        if (row && row.fingerprint !== fingerprint) result = { state: 'conflict' };
        else if (row?.state === 'succeeded') result = { state: 'cached', payload: JSON.parse(row.payload) };
        else if (row?.state === 'unknown') result = { state: 'unknown' };
        else if (row?.lease_until > time) result = { state: 'pending' };
        else if (row?.state === 'dispatching') {
          markUnknown.run(requestId, row.owner);
          result = { state: 'unknown' };
        } else {
          const owner = randomUUID();
          register.run(requestId, fingerprint, owner, time + leaseMs);
          result = { state: 'claimed', owner };
        }
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    beginDispatch({ requestId, owner }) {
      if (dispatch.run(requestId, owner, now()).changes !== 1) throw new Error('idempotency_claim_lost');
    },
    complete({ requestId, owner, payload }) {
      if (complete.run(JSON.stringify(payload), requestId, owner).changes !== 1) throw new Error('idempotency_claim_lost');
    },
    release({ requestId, owner }) {
      releaseClaim.run(requestId, owner);
      markUnknown.run(requestId, owner);
    },
    close() { db.close(); },
  };
}
