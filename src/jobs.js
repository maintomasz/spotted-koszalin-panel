// Ogłoszenia o pracę ze strony: wersja poprawiona przez AI (suwak „Oryginał / Poprawiony” w zakładce Praca).
// Powstaje raz na treść i zostaje w bazie panelu, więc przesuwanie suwaka nic nie kosztuje.
import { db } from './db.js';
import { getJob } from './site.js';
import { improveJob } from './ai.js';

db.exec(`CREATE TABLE IF NOT EXISTS job_ai (
  job_id INTEGER PRIMARY KEY, source TEXT NOT NULL, improved TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL
)`);

export const JOB_TEXTS = ['title', 'description', 'duties', 'requirements', 'benefits', 'company_bio', 'experience'];
const MAX_CHARS = 12_000;
const running = new Map(); // id → trwające tworzenie (żeby nie płacić dwa razy)

const clean = (t) => String(t ?? '').replace(/\r\n/g, '\n').trim();
const texts = (o) => Object.fromEntries(JOB_TEXTS.map((k) => [k, clean(o?.[k])]).filter(([, v]) => v));
const same = (a, b) => JSON.stringify(texts(a)) === JSON.stringify(texts(b));

function saved(id) {
  const r = db.prepare('SELECT * FROM job_ai WHERE job_id = ?').get(id);
  return r ? { source: JSON.parse(r.source), improved: JSON.parse(r.improved), note: r.note } : null;
}

// Treść od autora. Starsze ogłoszenia nie mają zapisanego oryginału: bierzemy to, co jest na stronie,
// a jeśli stoi tam już wersja od AI, to tekst, z którego powstała.
function sourceOf(job, prev) {
  if (job.original && Object.keys(job.original).length) return texts(job.original);
  if (prev && (same(job, prev.improved) || same(job, prev.source))) return prev.source;
  return texts(job);
}

export function jobVersions(id) {
  const key = Number(id);
  if (running.has(key)) return running.get(key);
  const work = (async () => {
    const job = await getJob(key);
    const prev = saved(key);
    const source = sourceOf(job, prev);
    if (prev && same(prev.source, source)) return prev;
    if (!source.description && !source.title) throw new Error('To ogłoszenie nie ma treści.');
    if (Object.values(source).join('').length > MAX_CHARS) throw new Error('Ogłoszenie jest za długie dla AI. Popraw je ręcznie.');
    const { result } = await improveJob(source, job.type);
    if (!result) throw new Error('AI odmówiło poprawienia tej treści. Popraw ją ręcznie albo odrzuć.');
    // tylko pola, które wypełnił autor: AI nie może dopisać np. wymagań, których nie było
    const improved = Object.fromEntries(Object.keys(source).map((k) => [k, clean(result[k]) || source[k]]));
    improved.title = improved.title?.replace(/\s+/g, ' ').slice(0, 120);
    const out = { source, improved, note: clean(result.note) };
    db.prepare(`INSERT INTO job_ai (job_id, source, improved, note, at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(job_id) DO UPDATE SET source = excluded.source, improved = excluded.improved, note = excluded.note, at = excluded.at`)
      .run(key, JSON.stringify(out.source), JSON.stringify(out.improved), out.note, Date.now());
    return out;
  })().finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

export const forgetJob = (id) => db.prepare('DELETE FROM job_ai WHERE job_id = ?').run(Number(id));
// Autor może usunąć ogłoszenie linkiem z maila, a strona kasuje stare sama. Raz na dobę usuwamy więc kopie treści,
// których ogłoszeń już nie ma. Błąd połączenia niczego nie kasuje.
export async function cleanupJobs() {
  db.prepare('DELETE FROM job_ai WHERE at < ?').run(Date.now() - 120 * 24 * 3600 * 1000);
  for (const { job_id: id } of db.prepare('SELECT job_id FROM job_ai').all()) {
    try { await getJob(id); } catch (err) { if (err.gone) forgetJob(id); }
  }
}
