// Baza danych (SQLite wbudowany w Node.js) – jeden plik w katalogu data/.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'spotted.db'));
db.exec(`
  PRAGMA busy_timeout = 5000;                     -- przy wgrywaniu nowej wersji dwie kopie panelu piszą do jednej bazy
  PRAGMA journal_mode = WAL;
  PRAGMA secure_delete = ON;                      -- usunięte dane nie zostają w pliku bazy
  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL DEFAULT 'facebook',      -- facebook | test | demo
    sender_id TEXT,
    sender_name TEXT,
    status TEXT NOT NULL DEFAULT 'new',           -- new | queued | publishing | published | failed | rejected | commercial | handled
    original_text TEXT NOT NULL DEFAULT '',
    attachments TEXT NOT NULL DEFAULT '[]',       -- [{type, file, mime, url}]
    has_video INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_user_message_at INTEGER NOT NULL,
    ai_status TEXT NOT NULL DEFAULT 'pending',    -- pending | running | done | error
    ai_result TEXT,
    ai_error TEXT,
    ai_cost_usd REAL NOT NULL DEFAULT 0,
    final_text TEXT,
    final_images TEXT,
    scheduled_at INTEGER,
    published_at INTEGER,
    fb_post_id TEXT,
    publish_error TEXT,
    decided_at INTEGER,
    reply_sent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sub_status ON submissions(status);
  CREATE INDEX IF NOT EXISTS idx_sub_sender ON submissions(sender_id, status);
  CREATE TABLE IF NOT EXISTS processed_mids (mid TEXT PRIMARY KEY, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  -- Historia wiadomości z każdą osobą (przychodzące i wysłane przez nas) – do widoku rozmowy.
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id TEXT NOT NULL,
    submission_id INTEGER,
    direction TEXT NOT NULL,                      -- in | out
    kind TEXT NOT NULL DEFAULT 'user',            -- user | reply | auto_published | auto_reject | auto_commercial | system
    text TEXT NOT NULL DEFAULT '',
    attachments TEXT NOT NULL DEFAULT '[]',
    pending INTEGER NOT NULL DEFAULT 0,           -- 1 = wiadomość po decyzji czekająca na klasyfikację AI
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_msg_sender ON messages(sender_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_msg_pending ON messages(pending);

  -- Kiedy moderator ostatnio pisał z tą osobą o reklamie na Facebooku (poza panelem).
  CREATE TABLE IF NOT EXISTS ad_talks (sender_id TEXT PRIMARY KEY, at INTEGER NOT NULL);

  -- Wątek (rozmowa) z osobą: otwarty = czeka na odpowiedź admina, zamknięty = załatwione.
  CREATE TABLE IF NOT EXISTS threads (
    sender_id TEXT PRIMARY KEY,
    sender_name TEXT,
    state TEXT NOT NULL DEFAULT 'closed',         -- open | closed
    reason TEXT,                                  -- conversation | after_published | after_rejected | after_commercial | ...
    summary TEXT,
    submission_id INTEGER,
    last_in_at INTEGER,
    last_out_at INTEGER,
    updated_at INTEGER NOT NULL
  );
`);
// Migracja: znaczniki na zgłoszeniu (np. „author_edit” – autor dopisał po zatwierdzeniu).
if (!db.prepare('PRAGMA table_info(submissions)').all().some((c) => c.name === 'flags')) {
  db.exec("ALTER TABLE submissions ADD COLUMN flags TEXT NOT NULL DEFAULT ''");
}
// Migracja: gotowe wersje treści (poprawiona, ugrzeczniona, najostrożniejsza) do suwaka na karcie.
// Ostatnia próba publikacji: kiedy i z jakim tekstem. Po tym poznajemy na Facebooku post, którego wysłanie przerwał restart.
if (!db.prepare('PRAGMA table_info(submissions)').all().some((c) => c.name === 'publish_started_at')) {
  db.exec('ALTER TABLE submissions ADD COLUMN publish_started_at INTEGER');
  db.exec('ALTER TABLE submissions ADD COLUMN publish_text TEXT');
}
if (!db.prepare('PRAGMA table_info(submissions)').all().some((c) => c.name === 'versions')) {
  db.exec('ALTER TABLE submissions ADD COLUMN versions TEXT');
}
// Dziennik kosztów AI (bez treści i osób). Zostaje po usunięciu zgłoszenia, więc „Wyczyść odrzucone” nie zaniża licznika.
db.exec(`
  CREATE TABLE IF NOT EXISTS ai_costs (submission_id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, usd REAL NOT NULL DEFAULT 0);
  CREATE TRIGGER IF NOT EXISTS trg_ai_costs_new AFTER INSERT ON submissions BEGIN
    INSERT OR REPLACE INTO ai_costs (submission_id, created_at, usd) VALUES (NEW.id, NEW.created_at, NEW.ai_cost_usd);
  END;
  -- Okres Opusa zamknięty 23.12.2026 o 00:00 (1797980400000): późniejszy koszt starego zgłoszenia idzie do osobnego wiersza (ujemny numer) z bieżącą datą.
  CREATE TRIGGER IF NOT EXISTS trg_ai_costs_upd AFTER UPDATE OF ai_cost_usd ON submissions
  WHEN NEW.created_at >= 1797980400000 OR unixepoch() < 1797980400 BEGIN
    UPDATE ai_costs SET usd = NEW.ai_cost_usd WHERE submission_id = NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS trg_ai_costs_late AFTER UPDATE OF ai_cost_usd ON submissions
  WHEN NEW.created_at < 1797980400000 AND unixepoch() >= 1797980400 AND NEW.ai_cost_usd > OLD.ai_cost_usd BEGIN
    INSERT INTO ai_costs (submission_id, created_at, usd) VALUES (-NEW.id, unixepoch() * 1000, NEW.ai_cost_usd - OLD.ai_cost_usd)
      ON CONFLICT(submission_id) DO UPDATE SET usd = usd + excluded.usd;
  END;
  INSERT OR IGNORE INTO ai_costs (submission_id, created_at, usd) SELECT id, created_at, ai_cost_usd FROM submissions;
`);
// Osoby piszące do strony – imię i link do rozmowy na Facebooku (do zakładki „Skrzynka”).
db.exec(`CREATE TABLE IF NOT EXISTS people (
  sender_id TEXT PRIMARY KEY,
  name TEXT,
  fb_link TEXT,
  checked_at INTEGER
)`);
// Migracja: szablon odpowiedzi zaproponowany przez AI dla rozmowy.
if (!db.prepare('PRAGMA table_info(threads)').all().some((c) => c.name === 'preset')) {
  db.exec('ALTER TABLE threads ADD COLUMN preset TEXT');
}

const JSON_FIELDS = ['attachments', 'ai_result', 'final_images', 'versions'];

export function parseRow(row) {
  if (!row) return row;
  const out = { ...row };
  for (const f of JSON_FIELDS) {
    if (out[f] != null) {
      try { out[f] = JSON.parse(out[f]); } catch { out[f] = null; }
    }
  }
  out.has_video = !!out.has_video;
  return out;
}

export function getSubmission(id) {
  return parseRow(db.prepare('SELECT * FROM submissions WHERE id = ?').get(id));
}

export function updateSubmission(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const vals = keys.map((k) => {
    const v = fields[k];
    if (JSON_FIELDS.includes(k) && v != null && typeof v !== 'string') return JSON.stringify(v);
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  });
  db.prepare(`UPDATE submissions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...vals, id);
}

export function insertSubmission(s) {
  const now = Date.now();
  const r = db.prepare(`INSERT INTO submissions
    (source, sender_id, sender_name, original_text, attachments, has_video, created_at, updated_at, last_user_message_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    s.source || 'facebook', s.sender_id || null, s.sender_name || null, s.original_text || '',
    JSON.stringify(s.attachments || []), s.has_video ? 1 : 0, s.created_at || now, now, s.created_at || now,
  );
  return Number(r.lastInsertRowid);
}

// Trwale usuwa zgłoszenia wraz z plikami zdjęć. Zwraca liczbę usuniętych zgłoszeń.
export function deleteSubmissionsWhere(whereSql, ...params) {
  const rows = db.prepare(`SELECT id, attachments FROM submissions WHERE ${whereSql}`).all(...params);
  for (const r of rows) {
    let atts = [];
    try { atts = JSON.parse(r.attachments || '[]'); } catch { /* ignore */ }
    for (const a of atts) {
      for (const f of [a.file, a.orig]) if (f) fs.rmSync(path.join(MEDIA_DIR, path.basename(f)), { force: true });
    }
    db.prepare('DELETE FROM submissions WHERE id = ?').run(r.id);
  }
  return rows.length;
}

// Jednorazowe przetworzenie wiadomości z Facebooka (FB czasem wysyła tę samą kilka razy).
export function markMidProcessed(mid) {
  const r = db.prepare('INSERT OR IGNORE INTO processed_mids (mid, at) VALUES (?, ?)').run(mid, Date.now());
  return r.changes > 0;
}
