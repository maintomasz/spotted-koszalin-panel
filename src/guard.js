// Bezpieczniki: dzienny budżet AI, limit ocen na osobę, ślad po „usuń moje dane” i filtr kontaktów dla automatu.
import crypto from 'node:crypto';
import { db } from './db.js';

const DAY = 24 * 3600 * 1000;
db.exec(`
  CREATE TABLE IF NOT EXISTS guard_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS ai_usage (at INTEGER NOT NULL, usd REAL NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_ai_usage_at ON ai_usage(at);
  CREATE TABLE IF NOT EXISTS ai_runs (who TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_ai_runs ON ai_runs(who, at);
  CREATE TABLE IF NOT EXISTS erased (who TEXT PRIMARY KEY, at INTEGER NOT NULL, block_until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS revoked_sessions (sid TEXT PRIMARY KEY, exp INTEGER NOT NULL);
`);
db.prepare("INSERT OR IGNORE INTO guard_meta (key, value) VALUES ('hmac_key', ?)").run(crypto.randomBytes(32).toString('hex'));
const KEY = db.prepare("SELECT value FROM guard_meta WHERE key = 'hmac_key'").get().value;
// Osobę zapisujemy tylko jako skrót – bez imienia, treści i numeru z Facebooka.
const who = (psid) => crypto.createHmac('sha256', KEY).update(String(psid)).digest('hex');

// ---------- Koszty AI ----------
const positive = (v, def) => (Number(v) > 0 ? Number(v) : def);
export const AI_DAILY_BUDGET_USD = positive(process.env.AI_DAILY_BUDGET_USD, 10);
const AI_MAX_PER_PERSON = positive(process.env.AI_MAX_PER_PERSON, 20);
export const AI_MAX_CHARS = 4000;

export function noteAiCost(usd) {
  db.prepare('INSERT INTO ai_usage (at, usd) VALUES (?, ?)').run(Date.now(), Number(usd) || 0);
}
export const aiSpent24h = () => db.prepare('SELECT COALESCE(SUM(usd), 0) AS s FROM ai_usage WHERE at > ?').get(Date.now() - DAY).s;
let warnedAt = 0;
export function assertAiBudget() {
  if (aiSpent24h() < AI_DAILY_BUDGET_USD) return;
  if (Date.now() - warnedAt > 3600_000) {
    warnedAt = Date.now();
    console.warn(`[Bezpieczeństwo] dzienny budżet AI (${AI_DAILY_BUDGET_USD} USD) wyczerpany – AI wstrzymane`);
  }
  throw new Error(`Dzienny limit kosztów AI (${AI_DAILY_BUDGET_USD} USD) jest wyczerpany – oceń ręcznie. Limit zwolni się w ciągu 24 h.`);
}
// Zwraca false, gdy jedna osoba wyczerpała swój dzienny limit ocen AI.
export function takeAiRun(psid) {
  if (!psid) return true;
  const w = who(psid);
  if (db.prepare('SELECT COUNT(*) AS n FROM ai_runs WHERE who = ? AND at > ?').get(w, Date.now() - DAY).n >= AI_MAX_PER_PERSON) return false;
  db.prepare('INSERT INTO ai_runs (who, at) VALUES (?, ?)').run(w, Date.now());
  return true;
}
export const clip = (s) => {
  const t = String(s || '');
  return t.length > AI_MAX_CHARS ? `${t.slice(0, AI_MAX_CHARS)}\n[…tekst skrócony, całość widzi moderator]` : t;
};

// ---------- „Usuń moje dane” ----------
export function noteErased(psid) {
  const now = Date.now();
  db.prepare(`INSERT INTO erased (who, at, block_until) VALUES (?, ?, ?)
    ON CONFLICT(who) DO UPDATE SET at = excluded.at, block_until = excluded.block_until`).run(who(psid), now, now + 7 * DAY);
}
export const erasedSince = (psid, since) => !!db.prepare('SELECT 1 FROM erased WHERE who = ? AND at >= ?').get(who(psid), since);
export const autoBlockedAfterErase = (psid) => !!db.prepare('SELECT 1 FROM erased WHERE who = ? AND block_until > ?').get(who(psid), Date.now());

// ---------- Wylogowane sesje ----------
export function revokeSession(sid, exp) {
  db.prepare('INSERT OR IGNORE INTO revoked_sessions (sid, exp) VALUES (?, ?)').run(sid, exp);
}
export const sessionRevoked = (sid) => !!db.prepare('SELECT 1 FROM revoked_sessions WHERE sid = ?').get(sid);

export function cleanupGuard() {
  const now = Date.now();
  db.prepare('DELETE FROM ai_usage WHERE at < ?').run(now - 2 * DAY);
  db.prepare('DELETE FROM ai_runs WHERE at < ?').run(now - 2 * DAY);
  db.prepare('DELETE FROM erased WHERE block_until < ?').run(now);
  db.prepare('DELETE FROM revoked_sessions WHERE exp < ?').run(now);
}

// ---------- Linki, adresy i telefony w postach dla automatu ----------
export function contactReason(raw) {
  const t = String(raw || '').normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
  if (/https?:|www\.|@|\b[a-z0-9-]{1,63}\.[a-z]{2,24}(?![a-ząćęłńóśźż])/i.test(t)) return 'link lub adres';
  if (/\b(kropka|dot|małpa|malpa)\s*(pl|com|eu|net|org|info|me|gmail|wp|o2|onet|interia)\b/i.test(t)) return 'link lub adres';
  if (/(?:\d[\s\-.,\/()+_*]*){7,}/.test(t)) return 'numer telefonu/ciąg cyfr';
  return null;
}
