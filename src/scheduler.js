// Kolejka: ocena AI w tle + publikowanie zatwierdzonych postów w odstępach czasu.
import { db, getSubmission, updateSubmission, parseRow, deleteSubmissionsWhere } from './db.js';
import { getSettings, fillPublishedTemplate, migrateSettings, getPresets } from './settings.js';
import { censorWords } from './censor.js';
import { versionsFor } from './versions.js';
import { analyzeSubmission, classifyFollowup, isPlainThanks, wantsPriceList, autoPublishCheck } from './ai.js';
import { fbEnabled, publishPost, findPost, getPermalink, getPageReplies, getUserName } from './facebook.js';
import { sendAndLog, upsertThread, getThread, recentDecision, waitingSubmission, sentAdRecently, jobAskedRecently, JOB_ASK_MS, refreshAdTalk, isAdReply, deleteMessagesWhere } from './threads.js';
import { createSubmission } from './inbox.js';
import { syncSite } from './site.js';
import { takeLead, isLeader, stopLeading, releaseLead } from './lead.js';
import { contactReason, autoBlockedAfterErase, takeAiRun, cleanupGuard } from './guard.js';

const MIN = 60 * 1000;
// Ludzie często wysyłają najpierw tekst, a zdjęcia po chwili (zmierzone: nawet po 100 s) – AI i automat czekają 2 minuty ciszy.
const AI_DEBOUNCE_MS = Number(process.env.AI_DEBOUNCE_SECONDS || 120) * 1000;
export const AI_WAIT_SECONDS = AI_DEBOUNCE_MS / 1000;

// Odstęp między postami (bez ciszy nocnej – posty wychodzą o każdej porze).
const intervalMs = (settings) => Math.max(1, Number(settings.interval_minutes) || 5) * MIN;

// Wyznacza godzinę publikacji dla nowo zatwierdzonego posta.
export function nextSlot(settings = getSettings()) {
  const interval = intervalMs(settings);
  const now = Date.now();
  const lastQueued = db.prepare("SELECT MAX(scheduled_at) AS t FROM submissions WHERE status IN ('queued','publishing')").get().t;
  const lastPublished = db.prepare("SELECT MAX(published_at) AS t FROM submissions WHERE status = 'published'").get().t;
  let slot = now + 30 * 1000;
  if (lastQueued) slot = Math.max(slot, lastQueued + interval);
  else if (lastPublished) slot = Math.max(slot, lastPublished + interval);
  return slot;
}

// Przelicza całą kolejkę od nowa (np. po wycofaniu posta lub zmianie odstępu).
export function reflowQueue() {
  const settings = getSettings();
  const interval = intervalMs(settings);
  const items = db.prepare("SELECT id FROM submissions WHERE status = 'queued' ORDER BY scheduled_at, id").all();
  const lastPublished = db.prepare("SELECT MAX(published_at) AS t FROM submissions WHERE status = 'published'").get().t;
  let slot = Math.max(Date.now() + 30 * 1000, lastPublished ? lastPublished + interval : 0);
  for (const { id } of items) {
    updateSubmission(id, { scheduled_at: slot });
    slot += interval;
  }
}

// ---------- Automatyczna publikacja bardzo bezpiecznych postów tekstowych ----------
// Czas na wycofanie: post z automatu czeka w kolejce co najmniej tyle, zanim wyjdzie na stronę.
export const AUTO_VETO_MS = 15 * MIN;
const AUTO_CATEGORIES = ['pytanie_polecenie', 'pomoc_dorazna', 'szukanie_towarzystwa', 'zgubione_znalezione', 'podziekowanie', 'spotted'];
// Pilne prośby o pomoc (przeprowadzka, przeniesienie, weterynarz, pilnie potrzebna rzecz) – krótszy czas na wycofanie i miejsce na początku kolejki.
export const URGENT_CATEGORIES = ['pomoc_dorazna'];
const AUTO_VETO_URGENT_MS = 5 * MIN;

// Godzina publikacji z pierwszeństwem: wskakuje przed resztę kolejki (pozostałe posty przesuwają się o jeden odstęp).
export function urgentSlot(minAt = 0) {
  const settings = getSettings();
  const interval = intervalMs(settings);
  const lastPublished = db.prepare("SELECT MAX(published_at) AS t FROM submissions WHERE status = 'published'").get().t;
  return Math.max(Date.now() + 30 * 1000, lastPublished ? lastPublished + interval : 0, minAt);
}

// Twarde warunki (bez AI). Zwraca powód odmowy albo null, gdy można pytać drugie AI.
export function autoBlockReason(sub, result) {
  const text = (result.suggested_text || sub.original_text || '').trim();
  if (sub.source !== 'facebook') return 'nie z Messengera';
  if (sub.status !== 'new') return 'zmienił się status';
  if (sentAdRecently(sub.sender_id, sub.id)) return 'trwa rozmowa o reklamie';
  if (result.verdict !== 'publish') return 'AI nie dało ✅';
  if (!AUTO_CATEGORIES.includes(result.category)) return `kategoria ${result.category}`;
  // Drobne uwagi ogólne (np. „pilnuj komentarzy”) nie blokują – blokuje każda uwaga o danych, tablicach, reklamie itp. albo poważniejsza.
  if ((result.issues || []).some((i) => i.severity !== 'niski' || i.type !== 'inne')) return 'AI widzi uwagi';
  if (result.suggested_preset) return 'AI proponuje szablon';
  if (sub.has_video || (sub.attachments || []).length) return 'są załączniki';
  if (String(sub.flags || '').includes('author_edit')) return 'autor dopisywał';
  if (text.length < 15 || text.length > 700) return 'za krótki lub za długi';
  // Sprawdzamy i tekst do publikacji, i oryginał autora.
  const contact = contactReason(text) || contactReason(sub.original_text);
  if (contact) return contact;
  if (sub.sender_id && autoBlockedAfterErase(sub.sender_id)) return 'ta osoba niedawno usunęła dane';
  // Ostrożnie z osobami, które ostatnio miały odrzucenie/reklamę.
  if (sub.sender_id && db.prepare(`SELECT 1 FROM submissions WHERE sender_id = ? AND id != ? AND status IN ('rejected','commercial')
      AND decided_at > ?`).get(sub.sender_id, sub.id, Date.now() - 7 * 24 * 3600 * 1000)) return 'ta osoba miała niedawno odrzucenie';
  return null;
}

// Co automat odrzuca sam: kategoria od AI → który szablon wysyła. Oba muszą się zgadzać, inaczej decyduje moderator.
// Leki: pełne odrzucenie bez odsyłania do grupy (takich treści nie wolno wrzucać nigdzie).
const AUTO_REJECT = {
  // Praca: prośba o uzupełnienie idzie raz; odpowiedź autora zawsze trafia już do moderatora.
  oferta_pracy: { preset: 'praca', flag: 'auto_praca', note: 'Daje pracę – automat poprosił o uzupełnienie ogłoszenia', once: true },
  szukam_pracy: { preset: 'szukam_pracy', flag: 'auto_praca', note: 'Szuka pracy – automat poprosił o uzupełnienie ogłoszenia', once: true },
  ogloszenie_drobne: { preset: 'grupa', flag: 'auto_grupa', note: 'Ogłoszenie drobne (kupię/sprzedam/oddam) – automatycznie odesłane na grupę' },
  leki: { preset: 'leki', flag: 'auto_leki', note: 'Prośba o leki – automatycznie odrzucone' },
};

// Automat sam wysyła szablon i zamyka zgłoszenie (widać je w Posty → Odrzucone i Posty → 🤖 Automat).
export async function maybeAutoRedirect(id, result) {
  const settings = getSettings();
  if (settings.auto_publish !== '1') return false;
  const rule = AUTO_REJECT[result.category];
  if (!rule || result.verdict !== 'reject' || result.suggested_preset !== rule.preset) return false;
  const sub = getSubmission(id);
  if (sub.source !== 'facebook' || !sub.sender_id || sub.status !== 'new') return false;
  if (sentAdRecently(sub.sender_id, id)) return false; // trwa rozmowa o reklamie – odpisuje moderator
  if (rule.once && jobAskedRecently(sub.sender_id)) return false;
  if (String(sub.flags || '').includes('_stopped')) return false; // moderator przywrócił – nie odrzucamy drugi raz
  if (sub.has_video || (sub.attachments || []).length) return false;
  if (Date.now() - sub.last_user_message_at > 23 * 3600 * 1000) return false;
  const preset = getPresets(settings).find((p) => p.id === rule.preset);
  if (!preset?.text?.trim()) return false;
  const replyStatus = await sendAndLog(sub.sender_id, preset.text.trim(), { kind: `preset_${rule.preset}`, submissionId: id });
  const fresh = getSubmission(id);
  if (!fresh) return true; // dane usunięto w trakcie wysyłania
  if (fresh.status !== 'new' || fresh.updated_at !== sub.updated_at) { // autor dosłał coś w trakcie wysyłania → karta zostaje dla moderatora
    updateSubmission(id, { reply_sent: replyStatus, flags: [...String(fresh.flags || '').split(',').filter(Boolean), `${rule.flag}_stopped`, 'po_automacie'].join(',') });
    return true;
  }
  updateSubmission(id, {
    status: 'rejected', decided_at: Date.now(), reply_sent: replyStatus,
    flags: [...String(sub.flags || '').split(',').filter(Boolean), rule.flag].join(','),
    ai_result: { ...sub.ai_result, auto_note: `🤖 ${rule.note}` },
  });
  console.log(`[Automat] #${id} odrzucone automatycznie (${result.category})`);
  return true;
}

// Wiadomość testowa z panelu: te same warunki i kontrola co przy automacie, ale wynik tylko dopisujemy do karty – nic nie publikujemy.
async function testAutoPublish(sub, result, settings) {
  const block = autoBlockReason({ ...sub, source: 'facebook' }, result);
  let note = `automat by nie puścił (${block})`;
  let cost = 0;
  if (!block) {
    const r = await autoPublishCheck({ originalText: sub.original_text, finalText: (result.suggested_text || sub.original_text).trim(), settings });
    cost = r.cost;
    note = `automat by ${r.result.safe ? 'puścił' : 'nie puścił'}: ${r.result.reason}`;
  }
  const fresh = getSubmission(sub.id);
  if (!fresh) return;
  updateSubmission(sub.id, { ai_cost_usd: (fresh.ai_cost_usd || 0) + cost, ai_result: { ...fresh.ai_result, auto_note: `🤖 TEST: ${note}` } });
}

async function maybeAutoPublish(id, result) {
  const settings = getSettings();
  if (settings.auto_publish !== '1') return;
  const sub = getSubmission(id);
  if (sub.source === 'test') return testAutoPublish(sub, result, settings);
  if (autoBlockReason(sub, result)) return;
  const finalText = (result.suggested_text || sub.original_text).trim();
  const { result: check, cost } = await autoPublishCheck({ originalText: sub.original_text, finalText, settings });
  const fresh = getSubmission(id);
  if (!fresh) return; // dane usunięto w trakcie
  updateSubmission(id, { ai_cost_usd: (fresh.ai_cost_usd || 0) + cost });
  // W międzyczasie moderator mógł już coś zrobić albo autor dopisać wiadomość – wtedy nie ruszamy.
  if (!check.safe || fresh.status !== 'new' || fresh.updated_at !== sub.updated_at || getSettings().auto_publish !== '1') {
    if (!check.safe) updateSubmission(id, { ai_result: { ...fresh.ai_result, auto_note: `🤖 Nie puszczone automatycznie: ${check.reason}` } });
    return;
  }
  const urgent = URGENT_CATEGORIES.includes(result.category);
  const when = urgent ? urgentSlot(Date.now() + AUTO_VETO_URGENT_MS) : Math.max(nextSlot(settings), Date.now() + AUTO_VETO_MS);
  updateSubmission(id, {
    status: 'queued', final_text: finalText, final_images: [], scheduled_at: when, decided_at: Date.now(), publish_error: null,
    flags: [...String(fresh.flags || '').split(',').filter(Boolean), 'auto'].join(','),
    ai_result: { ...fresh.ai_result, auto_note: `🤖 ${check.reason}` },
  });
  if (urgent) reflowFrom(id);
  console.log(`[Automat] #${id} w kolejce na ${new Date(when).toISOString()}${urgent ? ' (pilne)' : ''}`);
}

// Po wstawieniu pilnego posta: przesuwa resztę kolejki, żeby zachować odstęp za nim.
export function reflowFrom(urgentId) {
  const interval = intervalMs(getSettings());
  const items = db.prepare("SELECT id, scheduled_at FROM submissions WHERE status = 'queued' ORDER BY scheduled_at, (id = ?) DESC, id").all(urgentId);
  let slot = 0;
  for (const it of items) {
    const at = Math.max(it.scheduled_at, slot);
    if (at !== it.scheduled_at) updateSubmission(it.id, { scheduled_at: at });
    slot = at + interval;
  }
}

// ---------- Cennik z automatu ----------
// Moderator wysłał „Reklama”, a klient odpisał krótko „tak” / „poproszę cennik” → automat wysyła szablon „Cennik”, tak jak przycisk.
const OFFER_KINDS = ['preset_reklama', 'auto_commercial'];
const PRICE_WAIT_MS = Number(process.env.PRICE_WAIT_SECONDS || 30) * 1000; // chwila ciszy, bo ludzie piszą na raty
const priceSkipped = new Set(); // karty, których automat nie obsłużył – zostają dla moderatora
let priceBusy = false;
async function runPriceList() {
  if (priceBusy) return;
  priceBusy = true;
  try {
    const settings = getSettings();
    const preset = getPresets(settings).find((p) => p.id === 'cennik');
    if (settings.auto_publish !== '1' || !preset?.text?.trim()) return;
    const now = Date.now();
    const rows = db.prepare(`SELECT id FROM submissions WHERE status = 'new' AND ai_status = 'pending' AND source = 'facebook'
      AND sender_id IS NOT NULL AND updated_at < ? AND last_user_message_at > ?`).all(now - PRICE_WAIT_MS, now - 23 * 3600 * 1000);
    for (const { id } of rows) {
      const sub = getSubmission(id);
      const key = `${id}:${sub.updated_at}`;
      if (priceSkipped.has(key) || sub.has_video || (sub.attachments || []).length || !wantsPriceList(sub.original_text)) continue;
      // Ostatnie, co ta osoba od nas dostała, to oferta reklamy sprzed najwyżej 7 dni (więc cennika jeszcze nie ma).
      const last = db.prepare("SELECT kind, created_at FROM messages WHERE sender_id = ? AND direction = 'out' AND kind != 'system' ORDER BY created_at DESC, id DESC LIMIT 1").get(sub.sender_id);
      if (!last || !OFFER_KINDS.includes(last.kind) || last.created_at < now - 7 * 24 * 3600 * 1000) { priceSkipped.add(key); continue; }
      let claimed = false;
      try {
        // Moderator pisał po ofercie sam ze skrzynki Facebooka → „tak” może dotyczyć czegoś innego.
        // (Po wiadomości klienta liczą się tylko odpowiedzi o reklamie – autoresponder Facebooka nie blokuje.)
        const replies = fbEnabled() ? await getPageReplies(sub.sender_id) : [];
        if (replies.some((m) => m.at > last.created_at + 5000 && (m.at < sub.created_at || isAdReply(m.text)))) { priceSkipped.add(key); continue; }
        const fresh = getSubmission(id);
        if (!fresh || fresh.status !== 'new' || fresh.updated_at !== sub.updated_at) continue;
        updateSubmission(id, { status: 'conversation', decided_at: Date.now(), ai_status: 'skipped' }); // zajęte – przycisk w panelu nie wyśle drugi raz
        claimed = true;
        const replyStatus = await sendAndLog(sub.sender_id, preset.text.trim(), { kind: 'preset_cennik', submissionId: id });
        updateSubmission(id, {
          reply_sent: replyStatus, flags: [...String(fresh.flags || '').split(',').filter(Boolean), 'auto_cennik'].join(','),
          ai_result: { auto_note: '🤖 Zgoda po ofercie reklamy – automat wysłał cennik' },
        });
        openThread(sub.sender_id, { reason: 'conversation', summary: '🤖 Automat wysłał cennik', preset: 'cennik', submission_id: id, last_in_at: fresh.last_user_message_at, sender_name: fresh.sender_name });
        console.log(`[Automat] #${id} wysłano cennik`);
      } catch (err) {
        console.error(`[Automat] #${id} cennik:`, err.message);
        priceSkipped.add(key);
        if (claimed) updateSubmission(id, { status: 'new', decided_at: null, ai_status: 'pending' });
      }
    }
  } finally {
    priceBusy = false;
  }
}

const AD_PRESETS = ['reklama', 'cennik'];
let aiBusy = 0;
const AI_CONCURRENCY = 2;

async function runAi() {
  const cutoff = Date.now() - AI_DEBOUNCE_MS;
  const rows = db.prepare(`SELECT id FROM submissions WHERE ai_status = 'pending' AND status = 'new'
    AND (updated_at < ? OR source != 'facebook') ORDER BY id LIMIT ?`).all(cutoff, AI_CONCURRENCY - aiBusy);
  for (const { id } of rows) {
    aiBusy++;
    updateSubmission(id, { ai_status: 'running' });
    (async () => {
      if (getSubmission(id).source === 'facebook') await refreshAdTalk(getSubmission(id).sender_id);
      const sub = getSubmission(id);
      if (!sub) { aiBusy--; return; } // dane usunięto
      if (sub.status !== 'new') { updateSubmission(id, { ai_status: 'skipped' }); aiBusy--; return; } // moderator zdążył zdecydować
      const startedVersion = sub.updated_at;
      const afterAd = sentAdRecently(sub.sender_id, sub.id);
      const adFlags = afterAd ? { flags: [...new Set([...String(sub.flags || '').split(',').filter(Boolean), 'po_reklamie'])].join(',') } : {};
      // Oszczędność: wiadomości ze zdjęciami lub wideo ocenia tylko moderator (AI ich nie analizuje).
      if (sub.has_video || (sub.attachments || []).some((a) => a.type === 'image' || a.type === 'video' || a.type === 'image_error')) {
        updateSubmission(id, { ai_status: 'skipped', ai_result: null, ai_error: null, ...adFlags });
        aiBusy--;
        return;
      }
      // Oszczędność: po reklamie AI nie ocenia już dalszych wiadomości tej osoby – karta czeka na moderatora.
      // „Oceń ponownie” (flaga force_ai) zawsze ocenia.
      const forced = String(sub.flags || '').split(',').includes('force_ai');
      if (!forced && (sub.ai_result?.verdict === 'commercial' || AD_PRESETS.includes(sub.ai_result?.suggested_preset))) { // autor dopisał coś do karty o reklamie
        updateSubmission(id, { ai_status: 'done', ai_error: null });
        aiBusy--;
        return;
      }
      if (!forced && afterAd) {
        updateSubmission(id, { ai_status: 'skipped', ai_result: null, ai_error: null, ...adFlags });
        aiBusy--;
        return;
      }
      try {
        if (!takeAiRun(sub.sender_id)) throw new Error('Ta osoba wyczerpała dzienny limit ocen AI – oceń ręcznie.');
        // Kontekst: wcześniejsze zgłoszenia tej osoby z 24 h – żeby AI rozpoznało ciąg dalszy rozmowy.
        // Po prośbie o uzupełnienie ogłoszenia o pracę bierzemy 7 dni, żeby złożyć całość z obu wiadomości.
        const jobAsked = jobAskedRecently(sub.sender_id);
        const history = sub.sender_id
          ? db.prepare(`SELECT * FROM submissions WHERE sender_id = ? AND id != ? AND created_at > ? ORDER BY created_at DESC LIMIT 5`)
            .all(sub.sender_id, sub.id, Date.now() - (jobAsked ? JOB_ASK_MS : 24 * 3600 * 1000)).map(parseRow).reverse()
          : [];
        // Kolejna wiadomość tej samej osoby: najpierw tani model. Rozmowa → karta zostaje w „Do decyzji” z jego oceną,
        // nowy post (albo błąd taniego modelu) → pełna ocena. Karta już raz oceniona (dopisana treść, „Oceń ponownie”) → od razu pełna ocena.
        // Przy włączonych „Inteligentnych rozmowach” to samo robi wcześniej runFollowups.
        let followupCost = 0;
        if (history.length && !jobAsked && !forced && !sub.ai_result && getSettings().smart_routing !== '1') {
          const f = await classifyFollowup({ newText: sub.original_text, hasImages: false, decision: history.at(-1), settings: getSettings() })
            .catch((err) => { console.error(`[Dopisek] #${id}: ${err.message} – pełna ocena`); return null; });
          followupCost = f?.cost || 0;
          if (f && f.result.kind !== 'new_submission') {
            const cur = getSubmission(id);
            if (!cur) return; // dane usunięto w trakcie oceny
            updateSubmission(id, {
              ai_status: cur.updated_at !== startedVersion ? 'pending' : 'done', ai_error: null,
              ai_cost_usd: (cur.ai_cost_usd || 0) + followupCost,
              ai_result: {
                verdict: 'conversation', category: 'inne', summary: f.result.summary, issues: [], suggested_text: '', image_notes: [],
                commercial_reason: '', suggested_preset: f.result.suggested_preset || '', followup: true,
              },
            });
            return;
          }
        }
        const { result, cost: fullCost } = await analyzeSubmission(sub, getSettings(), history, { jobAsked });
        const cost = fullCost + followupCost;
        // Słowa typu „fajerwerki”, „petardy” zakrywamy gwiazdkami – także w postach, które puszcza automat.
        if (result.suggested_text || result.verdict === 'publish' || result.verdict === 'needs_edit') {
          const base = result.suggested_text || sub.original_text || '';
          const masked = censorWords(base, getSettings().censor_words);
          if (masked !== base) result.suggested_text = masked;
        }
        const fresh = getSubmission(id);
        if (!fresh) return; // dane usunięto w trakcie oceny
        // Jeśli w trakcie oceny doszła nowa wiadomość od tej osoby – oceniamy jeszcze raz.
        const changed = fresh.updated_at !== startedVersion;
        updateSubmission(id, {
          ai_status: changed ? 'pending' : 'done', ai_result: result, ai_error: null,
          ai_cost_usd: (fresh.ai_cost_usd || 0) + cost,
        });
        // Moderator zdecydował w trakcie oceny – automat już nic nie zmienia.
        if (fresh.status !== 'new') return;
        // Do poprawki → wersje na suwak robimy od razu w tle, żeby były gotowe, zanim moderator otworzy kartę.
        if (!changed && result.verdict === 'needs_edit' && (sub.original_text || '').trim()) {
          versionsFor(id).catch((err) => console.error(`[Wersje] #${id}:`, err.message));
        }
        // Rozmowa z adminem, a nie post → przenosimy do „Rozmów” jako otwarty wątek.
        if (!changed && result.verdict === 'conversation' && fresh.sender_id && getSettings().smart_routing === '1') {
          updateSubmission(id, { status: 'conversation', decided_at: Date.now() });
          openThread(fresh.sender_id, { reason: 'conversation', summary: result.summary, preset: result.suggested_preset || null, submission_id: id, last_in_at: fresh.last_user_message_at, sender_name: fresh.sender_name });
        } else if (!changed) {
          const redirected = await maybeAutoRedirect(id, result).catch((err) => { console.error(`[Automat] #${id}:`, err.message); return false; });
          if (!redirected) await maybeAutoPublish(id, result).catch((err) => console.error(`[Automat] #${id}:`, err.message));
        }
      } catch (err) {
        console.error(`[AI] zgłoszenie #${id}:`, err.message);
        updateSubmission(id, { ai_status: 'error', ai_error: String(err.message).slice(0, 500) });
      } finally {
        aiBusy--;
      }
    })();
  }
}

// Podziękowanie dla autora po publikacji (szablon „template_published”; pusty = nie wysyłamy).
async function notifyPublished(sub, postId) {
  const template = (getSettings().template_published || '').trim();
  if (!template) return null;
  if (sub.source !== 'facebook' || !sub.sender_id) return null;
  if (Date.now() - sub.last_user_message_at > 24 * 3600 * 1000) return 'nie wysłano podziękowania – minęło 24 h';
  try {
    const link = fbEnabled() ? await getPermalink(postId) : `https://www.facebook.com/${postId}`;
    const st = await sendAndLog(sub.sender_id, fillPublishedTemplate(template, link), { kind: 'auto_published', submissionId: sub.id });
    return st === 'wysłano' ? 'wysłano podziękowanie' : 'DEMO – nie wysłano podziękowania';
  } catch (err) {
    console.error(`[Publikacja] #${sub.id} podziękowanie nie wysłane:`, err.message);
    return 'błąd podziękowania: ' + String(err.message).slice(0, 200);
  }
}

// Numer posta zapisany już przy innym zgłoszeniu nie może być „tym szukanym”.
const tail = (id) => String(id).split('_').pop();
const takenBy = (id) => (postId) => !!db.prepare("SELECT 1 FROM submissions WHERE id != ? AND fb_post_id IS NOT NULL AND (fb_post_id = ? OR substr(fb_post_id, -length(?)) = ?)").get(id, postId, `_${tail(postId)}`, `_${tail(postId)}`);

// Czy poprzednia próba jednak się udała? (restart albo zerwane połączenie tuż po wysłaniu)
const findEarlier = (sub) => findPost(sub.publish_text ?? sub.final_text, (sub.publish_started_at || sub.scheduled_at) - 2 * MIN, takenBy(sub.id));

async function finishPublished(sub, postId, at = Date.now()) {
  updateSubmission(sub.id, { status: 'published', published_at: at, fb_post_id: postId, publish_error: null });
  console.log(`[Publikacja] #${sub.id} opublikowano (${postId})`);
  if (fbEnabled()) syncSite(postId);   // w tle: post od razu trafia też na spottedkoszalin.pl
  if (!getSubmission(sub.id)) {
    console.warn(`[RODO] autor usunął dane w trakcie publikacji – sprawdź post ${postId} na Facebooku`);
    return;
  }
  updateSubmission(sub.id, { reply_sent: await notifyPublished(sub, postId) });
}

// Brak odpowiedzi nie znaczy, że Facebook posta nie dodał. Takiej publikacji nie uznajemy za błąd, tylko ją sprawdzamy.
const noAnswer = (err) => err instanceof TypeError || ['TimeoutError', 'AbortError'].includes(err.name);

let publishing = null; // id zgłoszenia, które właśnie wysyłamy
export async function runPublisher() {
  if (publishing) return;
  const row = db.prepare("SELECT * FROM submissions WHERE status = 'queued' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 1").get(Date.now());
  if (!row) return;
  const sub = parseRow(row);
  // Zajęcie zgłoszenia jednym poleceniem: nawet druga kopia panelu nie weźmie tego samego posta.
  if (!Number(db.prepare("UPDATE submissions SET status = 'publishing' WHERE id = ? AND status = 'queued'").run(sub.id).changes)) return;
  publishing = sub.id;
  try {
    const images = (sub.attachments || []).filter((a) => a.type === 'image' && (sub.final_images || []).includes(a.file));
    const vSel = (sub.final_images || []).find((f) => String(f).startsWith('video:'));
    const video = vSel ? (sub.attachments || [])[Number(vSel.slice(6))] : null;
    if (vSel && video?.type !== 'video') throw new Error('Nie znaleziono wideo do publikacji');
    if (!fbEnabled()) { await finishPublished(sub, 'DEMO-' + sub.id); return; }
    // Ponowna próba: najpierw patrzymy, czy post z poprzedniej już nie wisi, żeby nie dodać go drugi raz.
    if (sub.publish_started_at) {
      let earlier;
      try { earlier = await findEarlier(sub); } catch (err) { throw new Error(`Nie wysłano: nie udało się sprawdzić, czy post już jest na Facebooku (${err.message})`); }
      if (earlier) { await finishPublished(sub, earlier.id, earlier.at); return; }
    }
    updateSubmission(sub.id, { publish_started_at: Date.now(), publish_text: sub.final_text || '' });
    let postId;
    try {
      postId = await publishPost({ text: sub.final_text || '', images: video ? [] : images, video });
    } catch (err) {
      if (!noAnswer(err)) throw err;
      console.warn(`[Publikacja] #${sub.id} brak odpowiedzi Facebooka (${err.message}) – sprawdzę, czy post się pojawił`);
      return; // zostaje „publishing”, dalej zajmuje się tym recoverPublishing
    }
    await finishPublished(sub, postId);
  } catch (err) {
    console.error(`[Publikacja] #${sub.id} błąd:`, err.message);
    if (getSubmission(sub.id)?.status !== 'published') updateSubmission(sub.id, { status: 'failed', publish_error: String(err.message).slice(0, 500) });
  } finally {
    publishing = null;
  }
}

// Publikacje bez zakończenia (restart, awaria, brak odpowiedzi): sprawdzamy na Facebooku, czy post jest.
const CHECK_AFTER = 1 * MIN;
let recovering = false;
export async function recoverPublishing(now = Date.now()) {
  if (recovering || !fbEnabled()) return;
  recovering = true;
  try {
    for (const row of db.prepare("SELECT * FROM submissions WHERE status = 'publishing'").all()) {
      const sub = parseRow(row);
      const age = now - (sub.publish_started_at || sub.scheduled_at);
      if (sub.id === publishing || age < CHECK_AFTER) continue;
      const hasVideo = (sub.final_images || []).some((f) => String(f).startsWith('video:'));
      const giveUp = (hasVideo ? 20 : 5) * MIN;   // film Facebook najpierw przetwarza
      try {
        const found = await findEarlier(sub);
        if (found) { console.log(`[Publikacja] #${sub.id} była przerwana, ale post jest na Facebooku`); await finishPublished(sub, found.id, found.at); continue; }
        if (age < giveUp) continue;
        updateSubmission(sub.id, { status: 'failed', publish_error: (sub.publish_text ?? sub.final_text ?? '').trim()
          ? 'Publikacja została przerwana. Panel sprawdził: posta nie ma na Facebooku, możesz ją ponowić.'
          : 'Publikacja została przerwana. Post nie ma tekstu, więc sprawdź sam na Facebooku, czy się pojawił, zanim ją ponowisz.' });
      } catch (err) {
        console.warn(`[Publikacja] #${sub.id} nie udało się sprawdzić na Facebooku:`, err.message);
        if (age > 30 * MIN) updateSubmission(sub.id, { status: 'failed', publish_error: 'Publikacja została przerwana, a Facebook nie odpowiada. Sprawdź tam, czy post się pojawił. Przed ponowieniem panel sprawdzi to jeszcze raz.' });
      }
    }
  } finally { recovering = false; }
}

// Otwiera (albo ponownie otwiera) wątek rozmowy z osobą.
function openThread(senderId, fields) {
  const cur = getThread(senderId);
  const name = fields.sender_name || cur?.sender_name
    || db.prepare('SELECT sender_name FROM submissions WHERE sender_id = ? AND sender_name IS NOT NULL ORDER BY id DESC LIMIT 1').get(senderId)?.sender_name;
  upsertThread(senderId, { ...fields, sender_name: name || null, state: 'open' });
  if (!name) getUserName(senderId).then((n) => n && upsertThread(senderId, { sender_name: n }));
}

// Kolejne wiadomości tej samej osoby z 24 h (po decyzji albo gdy poprzednia czeka): po minucie ciszy AI decyduje – dzięki / pytanie / nowe zgłoszenie.
let followupBusy = false;
async function runFollowups() {
  if (followupBusy) return;
  followupBusy = true;
  try {
    const senders = db.prepare(`SELECT sender_id, MAX(created_at) AS last FROM messages WHERE pending = 1 GROUP BY sender_id
      HAVING last < ?`).all(Date.now() - AI_DEBOUNCE_MS);
    for (const { sender_id: senderId } of senders) {
      await refreshAdTalk(senderId);
      const msgs = db.prepare('SELECT * FROM messages WHERE sender_id = ? AND pending = 1 ORDER BY created_at').all(senderId)
        .map((m) => ({ ...m, attachments: JSON.parse(m.attachments || '[]') }));
      if (!msgs.length) continue;
      const text = msgs.map((m) => m.text).filter(Boolean).join('\n\n');
      const atts = msgs.flatMap((m) => m.attachments).filter((a) => a.type !== 'sticker');
      const waiting = waitingSubmission(senderId);
      const decided = recentDecision(senderId);
      const decision = (waiting && (!decided || waiting.id > decided.id) ? waiting : decided) || (getThread(senderId)?.submission_id ? getSubmission(getThread(senderId).submission_id) : null);
      let kind = 'question';
      let summary = '';
      let preset = null;
      // „ok” po ofercie reklamy albo w rozmowie z adminem może znaczyć „tak, chcę” – wtedy zawsze pytamy AI.
      const plain = !atts.length && ['published', 'rejected', 'new'].includes(decision?.status) && isPlainThanks(text) && !sentAdRecently(senderId);
      if (plain) kind = 'thanks';
      else if (atts.some((a) => ['image', 'video', 'image_error'].includes(a.type))) kind = 'new_submission'; // zdjęcia i wideo bez AI → karta dla moderatora
      else if (sentAdRecently(senderId)) kind = 'new_submission'; // po reklamie bez AI → karta dla moderatora
      else try {
        if (!takeAiRun(senderId)) throw new Error('dzienny limit ocen AI dla tej osoby');
        const { result, cost } = await classifyFollowup({ newText: text, hasImages: atts.some((a) => a.type === 'image'), decision, settings: getSettings() });
        if (decision) db.prepare('UPDATE submissions SET ai_cost_usd = ai_cost_usd + ? WHERE id = ?').run(cost, decision.id);
        kind = result.kind;
        summary = result.summary;
        preset = result.suggested_preset || null;
      } catch (err) {
        console.error('[Po decyzji] klasyfikacja nie powiodła się – traktuję jako pytanie:', err.message);
        summary = 'AI nie oceniło – sprawdź wiadomość.';
      }
      const ids = msgs.map((m) => m.id);
      const mark = (submissionId) => db.prepare(`UPDATE messages SET pending = 0${submissionId ? ', submission_id = ?' : ''} WHERE id IN (${ids.map(() => '?').join(',')})`)
        .run(...(submissionId ? [submissionId] : []), ...ids);
      if (kind === 'thanks') {
        mark(null);
        console.log(`[Po decyzji] podziękowanie – pominięto (bez wpisu w panelu)`);
      } else if (kind === 'new_submission') {
        const last = msgs[msgs.length - 1];
        const id = createSubmission({ psid: senderId, text, attachments: atts, hasVideo: atts.some((a) => a.type === 'video'), ts: last.created_at });
        mark(id);
        console.log(`[Po decyzji] nowe zgłoszenie #${id}`);
      } else {
        mark(null);
        const reasonBy = { published: 'after_published', rejected: 'after_rejected', commercial: 'after_commercial', handled: 'after_handled', conversation: 'conversation' };
        openThread(senderId, {
          reason: reasonBy[decision?.status] || 'conversation', summary, preset, submission_id: decision?.id ?? null,
          last_in_at: msgs[msgs.length - 1].created_at,
        });
        console.log(`[Po decyzji] pytanie – otwarto rozmowę`);
      }
    }
  } finally {
    followupBusy = false;
  }
}

// Retencja (RODO): zgłoszenia starsze niż RETENTION_DAYS są trwale usuwane razem ze zdjęciami.
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS) >= 1 ? Number(process.env.RETENTION_DAYS) : 180;
function runCleanup() {
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 3600 * 1000;
  const n = deleteSubmissionsWhere("created_at < ? AND status NOT IN ('queued','publishing')", cutoff);
  deleteMessagesWhere('created_at < ?', cutoff);
  db.prepare('DELETE FROM threads WHERE COALESCE(last_in_at, updated_at) < ?').run(cutoff);
  cleanupGuard();
  // Osoby, po których nie została żadna wiadomość ani zgłoszenie.
  db.prepare('DELETE FROM people WHERE sender_id NOT IN (SELECT sender_id FROM messages) AND sender_id NOT IN (SELECT sender_id FROM submissions WHERE sender_id IS NOT NULL)').run();
  db.prepare('DELETE FROM processed_mids WHERE at < ?').run(cutoff);
  if (n) console.log(`[Retencja] usunięto ${n} zgłoszeń starszych niż ${RETENTION_DAYS} dni`);
}

// Raz, w chwili przejęcia dyżuru: dokończ to, co przerwała poprzednia kopia panelu.
function onLead() {
  reflowQueue();
  if (fbEnabled()) syncSite('', [5_000]);   // po restarcie strona nadrabia posty opublikowane tuż przed nim
  runCleanup();
  db.prepare("UPDATE submissions SET ai_status = 'pending' WHERE ai_status = 'running'").run();
  // Karty z dawnym komunikatem o przerwaniu: panel umie je już sprawdzić sam.
  db.prepare("UPDATE submissions SET status = 'publishing', publish_started_at = scheduled_at, publish_text = final_text WHERE status = 'failed' AND publish_started_at IS NULL AND publish_error LIKE 'Publikacja przerwana restartem%'").run();
  // Migracja: stare karty „rozmowa” (status new + ocena conversation) → wątki.
  for (const r of db.prepare("SELECT * FROM submissions WHERE status = 'new' AND json_extract(ai_result, '$.verdict') = 'conversation'").all().map(parseRow)) {
    if (!r.sender_id) continue;
    updateSubmission(r.id, { status: 'conversation', decided_at: Date.now() });
    openThread(r.sender_id, { reason: 'conversation', summary: r.ai_result?.summary, submission_id: r.id, last_in_at: r.last_user_message_at, sender_name: r.sender_name });
  }
}

let active = 0; // ile zadań w tle właśnie trwa
export function startWorkers() {
  migrateSettings();
  const lead = () => {
    try { if (takeLead()) { console.log('[Praca w tle] ta kopia panelu przejmuje dyżur'); onLead(); } } catch (err) { console.error('[Praca w tle]', err.message); }
  };
  const every = (ms, name, fn) => setInterval(async () => {
    if (!isLeader()) return;
    active++;
    try { await fn(); } catch (e) { console.error(`[${name}]`, e); } finally { active--; }
  }, ms);
  lead();
  setInterval(lead, 5000);
  every(6 * 3600 * 1000, 'Porządki', runCleanup);
  every(5000, 'Cennik', runPriceList);
  every(5000, 'AI', runAi);
  every(5000, 'Po decyzji', runFollowups);
  every(15000, 'Publikacja', runPublisher);
  every(20000, 'Publikacja', () => recoverPublishing());
}

// Zamykanie (wgranie nowej wersji): nic nowego nie zaczynamy, trwającą publikację zawsze kończymy, na resztę czekamy do 8 s.
export async function stopWorkers() {
  stopLeading();
  const start = Date.now();
  while (publishing || ((active || aiBusy) && Date.now() - start < 8000)) await new Promise((r) => setTimeout(r, 100));
  releaseLead();
}
