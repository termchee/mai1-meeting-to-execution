// Child process for the concurrent-apply test: opens its own connection and applies at a shared start time.
import { openDb } from '../../src/db.js';
import { apply } from '../../src/review.js';

const [dbPath, proposalId, revision, actor, idemKey, startAt] = process.argv.slice(2);
const db = openDb(dbPath);
while (Date.now() < Number(startAt)) { /* spin until the shared start time */ }
try {
  const r = apply(db, { proposalId, revision: Number(revision), idempotencyKey: idemKey }, actor);
  console.log(JSON.stringify({ ok: true, replayed: r.replayed, receiptId: r.receipt.id, resultId: r.result.id }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, code: e.code, message: e.message }));
}
