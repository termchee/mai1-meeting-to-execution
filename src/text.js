// Text helpers: transcript normalisation, hashing and a simple title similarity score.
import { createHash } from 'node:crypto';

export const NORMALIZE_METHOD = 'nfc-crlf-trim-collapse-v1';

export function normalizeTranscript(raw) {
  return String(raw)
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

const squash = (s) => String(s).normalize('NFC').toLowerCase().replace(/\s+/g, '');

/** Dice coefficient on character bigrams; 0..1. Used only to surface candidates for a human to choose. */
export function similarity(a, b) {
  const x = squash(a);
  const y = squash(b);
  if (!x.length || !y.length) return 0;
  if (x === y) return 1;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const gx = grams(x);
  const gy = grams(y);
  let hit = 0;
  for (const [g, n] of gx) hit += Math.min(n, gy.get(g) || 0);
  const total = Math.max(1, x.length - 1) + Math.max(1, y.length - 1);
  return (2 * hit) / total;
}
