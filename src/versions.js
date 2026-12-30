// Cztery wersje treści posta: oryginał, poprawiona, ugrzeczniona i maksymalnie ostrożna.
// Powstają raz na zgłoszenie (przy „do poprawki” od razu, w innych kartach po przesunięciu suwaka) i zostają w bazie.
import { getSubmission, updateSubmission } from './db.js';
import { getSettings } from './settings.js';
import { rewriteVersions } from './ai.js';
import { censorWords } from './censor.js';
import { AI_MAX_CHARS } from './guard.js';

const running = new Map(); // klucz: id + treść → trwające tworzenie (żeby nie płacić dwa razy)

export function versionsFor(id) {
  const sub = getSubmission(id);
  const source = (sub?.original_text || '').trim();
  if (!source) return Promise.reject(new Error('Ta wiadomość nie ma tekstu.'));
  if (source.length > AI_MAX_CHARS) return Promise.reject(new Error('Tekst jest za długi dla AI – popraw go ręcznie.'));
  if (sub.versions?.source === source) return Promise.resolve(sub.versions);
  const key = `${id}|${source}`;
  if (running.has(key)) return running.get(key);
  const job = (async () => {
    const settings = getSettings();
    const { result, cost } = await rewriteVersions(sub, settings);
    const fresh = getSubmission(id);
    if (!fresh) throw new Error('Tego zgłoszenia już nie ma.');
    updateSubmission(id, { ai_cost_usd: (fresh.ai_cost_usd || 0) + cost });
    if (!result) throw new Error('AI odmówiło przerobienia tej treści – popraw ją ręcznie albo odrzuć.');
    const c = (t) => censorWords(String(t || '').trim(), settings.censor_words);
    const versions = { source, corrected: c(result.corrected), polite: c(result.polite), safest: c(result.safest), risk: result.risk, note: result.note };
    if (!versions.corrected || !versions.polite || !versions.safest) throw new Error('AI zwróciło pustą wersję – spróbuj jeszcze raz.');
    if ((fresh.original_text || '').trim() !== source) throw new Error('Autor właśnie coś dopisał – odśwież kartę.');
    updateSubmission(id, { versions });
    return versions;
  })().finally(() => running.delete(key));
  running.set(key, job);
  return job;
}
