// Połączenie ze stroną spottedkoszalin.pl – ogłoszenia o pracę (zakładka „Praca” w panelu).
// Dane ogłoszeń są na stronie; panel tylko je pobiera i wysyła decyzje.
// Konfiguracja: SITE_API_URL (np. https://spottedkoszalin.pl) i SITE_API_TOKEN (ten sam co PANEL_API_TOKEN na stronie).

import crypto from 'node:crypto';

const BASE = () => (process.env.SITE_API_URL || 'https://spottedkoszalin.pl').replace(/\/+$/, '');
const TOKEN = () => process.env.SITE_API_TOKEN || '';
const FB_KEY = () => process.env.FB_PAGE_ACCESS_TOKEN || '';
// Wystarczy jeden z kluczy: SITE_API_TOKEN albo klucz strony FB, którym panel podpisuje zapytania (strona ma ten sam).
export const siteEnabled = () => !!(TOKEN() || FB_KEY());

function signature(method, uri, body) {
  const time = String(Math.floor(Date.now() / 1000));
  const hash = crypto.createHash('sha256').update(body || '').digest('hex');
  const sign = crypto.createHmac('sha256', FB_KEY()).update(['jobs', time, method, uri, hash].join('|')).digest('hex');
  return { 'X-Sync-Time': time, 'X-Sync-Signature': sign };
}

let cachedPending = null;

export async function siteRequest(path, { method = 'GET', body } = {}) {
  if (!siteEnabled()) {
    const e = new Error('Strona nie jest podłączona: na serwerze panelu brakuje SITE_API_TOKEN albo FB_PAGE_ACCESS_TOKEN.');
    e.status = 503;
    throw e;
  }
  // Klucz idzie w X-Panel-Token; Authorization zostaje wolne na hasło katalogu z Hostido (SITE_BASIC_AUTH="login:hasło"),
  // dopóki strona jest zabezpieczona hasłem.
  const headers = { Accept: 'application/json' };
  if (TOKEN()) headers['X-Panel-Token'] = TOKEN();
  if (process.env.SITE_BASIC_AUTH) headers.Authorization = `Basic ${Buffer.from(process.env.SITE_BASIC_AUTH).toString('base64')}`;
  else if (TOKEN()) headers.Authorization = `Bearer ${TOKEN()}`;
  if (body) headers['Content-Type'] = 'application/json';
  // bez „/” na końcu ścieżki: serwer strony przekierowuje takie adresy, a wtedy podpis się nie zgadza
  const url = `${BASE()}/api/panel/jobs${path}`;
  const payload = body ? JSON.stringify(body) : undefined;
  if (FB_KEY()) Object.assign(headers, signature(method, `/api/panel/jobs${path}`, payload));
  const init = { method, headers, body: payload, signal: AbortSignal.timeout(15000) };
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    const e = new Error(`Nie udało się połączyć ze stroną (${err.name === 'TimeoutError' ? 'brak odpowiedzi' : err.message}).`);
    e.status = 502;
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error || data.message || (res.status === 401 ? 'Strona odrzuciła klucz panelu.' : `Błąd strony ${res.status}`);
    const e = new Error(msg);
    e.status = res.status === 422 || res.status === 409 ? res.status : 502;   // 409 = autor zdążył poprawić ogłoszenie
    e.gone = res.status === 404;   // strona potwierdza, że takiego ogłoszenia nie ma
    throw e;
  }
  return data;
}

export async function listJobs(status) {
  const data = await siteRequest(`?status=${encodeURIComponent(status || 'pending')}`);
  cachedPending = data.counts?.pending ?? cachedPending;
  return data;
}

// Licznik czekających ogłoszeń do zakładki (odświeżany w tle, żeby nie spowalniać panelu)
export const pendingJobsCount = () => cachedPending;
export function startSitePolling() {
  if (!siteEnabled()) return;
  const tick = () => listJobs('pending').catch(() => {});
  tick();
  setInterval(tick, 30_000).unref();
}

const ACTIONS = new Set(['approve', 'reject', 'extend', 'unpublish']);
export async function jobAction(id, action, body = {}) {
  if (!ACTIONS.has(action)) throw Object.assign(new Error('Nieznana akcja'), { status: 400 });
  const out = await siteRequest(`/${Number(id)}/${action}`, { method: 'POST', body });
  listJobs('pending').catch(() => {});
  return out;
}

export const getJob = (id) => siteRequest(`/${Number(id)}`);

// Na stałe, razem z danymi i plikami
export async function deleteJob(id) {
  const out = await siteRequest(`/${Number(id)}`, { method: 'DELETE' });
  listJobs('pending').catch(() => {});
  return out;
}

export async function updateJob(id, fields) {
  return siteRequest(`/${Number(id)}`, { method: 'PATCH', body: fields });
}

// ---------- Natychmiastowe pojawienie się posta na stronie ----------
// Po publikacji na Facebooku mówimy stronie: „pobierz teraz”. Podpis robimy kluczem strony FB, który mają panel i strona
// (FB_PAGE_ACCESS_TOKEN = FB_PAGE_TOKEN na stronie), a sam klucz nie jest wysyłany.
const SYNC_URL = () => `${BASE() || 'https://spottedkoszalin.pl'}/api/panel/sync`;
// Facebook czasem oddaje nowy post w API dopiero po chwili, dlatego próbujemy kilka razy. Potem i tak zadziała automat strony (co 10 minut).
export const SYNC_DELAYS = [2_000, 10_000, 30_000, 90_000];

async function requestSync(postId) {
  const time = String(Math.floor(Date.now() / 1000));
  const signature = crypto.createHmac('sha256', process.env.FB_PAGE_ACCESS_TOKEN).update(`sync|${time}|${postId}`).digest('hex');
  const res = await fetch(SYNC_URL(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Sync-Time': time, 'X-Sync-Signature': signature },
    body: JSON.stringify({ fb_post_id: postId }),
    signal: AbortSignal.timeout(110_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// Działa w tle i nigdy nie rzuca błędu: publikacja na Facebooku nie może zależeć od strony.
export async function syncSite(postId = '', delays = SYNC_DELAYS) {
  if (!process.env.FB_PAGE_ACCESS_TOKEN) return false;
  const id = String(postId || '');
  for (const delay of delays) {
    await new Promise((r) => setTimeout(r, delay).unref());
    try {
      const out = await requestSync(id);
      // wideo ma na Facebooku inny numer niż post, więc wystarczy, że doszło coś nowego
      if (!id || out.found || out.new > 0) {
        console.log(`[Strona] pobrała posty (${id || 'start panelu'}), nowych: ${out.new}`);
        return true;
      }
    } catch (err) {
      console.warn('[Strona] nie udało się od razu pobrać posta:', err.message);
      if (err.status === 401) return false;   // zły klucz – ponawianie nic nie da
    }
  }
  return false;
}
