// Integracja z Facebookiem (Graph API): odbiór wiadomości, publikacja postów, odpowiedzi do nadawców.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MEDIA_DIR } from './db.js';

const GRAPH = () => `https://graph.facebook.com/${process.env.FB_GRAPH_VERSION || 'v24.0'}`;
const TOKEN = () => process.env.FB_PAGE_ACCESS_TOKEN;
const PAGE_ID = () => process.env.FB_PAGE_ID;

export const fbEnabled = () => !!(TOKEN() && PAGE_ID());

// Sprawdza, że webhook naprawdę przyszedł od Facebooka (podpis HMAC kluczem App Secret).
export function verifySignature(rawBody, header) {
  const secret = process.env.FB_APP_SECRET;
  if (!secret) return false;
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

async function graph(method, endpoint, { params = {}, body, signal } = {}) {
  const url = new URL(`${GRAPH()}/${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('access_token', TOKEN());
  const res = await fetch(url, { method, body, signal: signal || AbortSignal.timeout(60_000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const msg = json.error?.message || `HTTP ${res.status}`;
    throw new Error(`Facebook: ${msg}`);
  }
  return json;
}

// Diagnostyka: jakie uprawnienia ma token strony i czego brakuje do publikowania/odpisywania.
export const REQUIRED_SCOPES = ['pages_messaging', 'pages_manage_posts', 'pages_read_engagement', 'pages_show_list'];
export async function diagnose() {
  const out = { pageIdConfigured: PAGE_ID() || null, appSecretConfigured: !!process.env.FB_APP_SECRET, verifyTokenConfigured: !!process.env.FB_VERIFY_TOKEN };
  if (!TOKEN()) return { ...out, error: 'Brak FB_PAGE_ACCESS_TOKEN' };
  try {
    out.tokenOwner = await graph('GET', 'me', { params: { fields: 'id,name' } });
  } catch (err) { out.tokenOwnerError = err.message; }
  try {
    const app = await graph('GET', 'app', { params: { fields: 'id,name' } });
    out.app = app;
    if (process.env.FB_APP_SECRET) {
      const url = new URL(`${GRAPH()}/debug_token`);
      url.searchParams.set('input_token', TOKEN());
      url.searchParams.set('access_token', `${app.id}|${process.env.FB_APP_SECRET}`);
      const j = await (await fetch(url)).json();
      const d = j.data || {};
      out.tokenType = d.type;
      out.valid = d.is_valid;
      out.expires = d.expires_at ? (d.expires_at === 0 ? 'nigdy' : new Date(d.expires_at * 1000).toISOString()) : 'nigdy';
      out.scopes = d.scopes || [];
      out.missingScopes = REQUIRED_SCOPES.filter((s) => !(d.scopes || []).includes(s));
      if (j.error) out.debugError = j.error.message;
    }
  } catch (err) { out.appError = err.message; }
  out.tokenMatchesPage = out.tokenOwner ? String(out.tokenOwner.id) === String(PAGE_ID()) : null;
  // Testowe wywołania API wymagane przez Meta w App Review (liczą się dla uprawnień w zakładce „Testing”).
  out.testCalls = [];
  const test = async (label, endpoint, params) => {
    try {
      await graph('GET', endpoint, { params });
      out.testCalls.push({ label, ok: true });
    } catch (err) {
      out.testCalls.push({ label, ok: false, error: err.message });
    }
  };
  if (PAGE_ID()) {
    await test('pages_read_engagement (posty strony)', `${PAGE_ID()}/feed`, { limit: '1', fields: 'id,created_time' });
    await test('pages_read_engagement (dane strony)', PAGE_ID(), { fields: 'id,name,fan_count' });
    await test('pages_manage_metadata (subskrypcja webhooka)', `${PAGE_ID()}/subscribed_apps`, {});
  }
  return out;
}

export async function getUserName(psid) {
  if (!/^\d+$/.test(String(psid))) return null;
  try {
    const u = await graph('GET', psid, { params: { fields: 'first_name,last_name,name' } });
    return u.name || [u.first_name, u.last_name].filter(Boolean).join(' ') || null;
  } catch {
    return null;
  }
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp' };

// Pobieramy tylko z serwerów Meta i przerywamy, gdy plik jest za duży (żeby nikt nie zapchał pamięci ani dysku).
const MAX_IMAGE = 25 * 1024 * 1024;
const MAX_VIDEO = 200 * 1024 * 1024;
export function metaUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  return u.protocol === 'https:' && /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com)$/.test(u.hostname);
}
async function fetchLimited(url, max, what) {
  if (!metaUrl(url)) throw new Error('Plik nie pochodzi z serwera Facebooka – nie pobieram');
  let res;
  for (let hop = 0; ; hop++) {
    res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(120_000) });
    if (![301, 302, 303, 307, 308].includes(res.status)) break;
    url = new URL(res.headers.get('location') || '', url).href;
    if (hop >= 3 || !metaUrl(url)) throw new Error('Podejrzane przekierowanie pliku – nie pobieram');
  }
  if (!res.ok) throw new Error(`Nie udało się pobrać ${what} (HTTP ${res.status})`);
  const tooBig = () => new Error(`Plik jest za duży (ponad ${max / 1024 / 1024} MB)`);
  if (Number(res.headers.get('content-length')) > max) { await res.body?.cancel(); throw tooBig(); }
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > max) throw tooBig();
    parts.push(chunk);
  }
  return { buf: Buffer.concat(parts), type: (res.headers.get('content-type') || '').split(';')[0].trim() };
}

// Pobiera zdjęcie z Facebooka na dysk (linki FB wygasają, więc trzymamy kopię).
export async function downloadImage(url) {
  const { buf, type } = await fetchLimited(url, MAX_IMAGE, 'zdjęcia');
  return saveMedia(buf, type || 'image/jpeg');
}

// Pobiera wideo z Messengera na dysk, żeby dało się je obejrzeć w panelu i opublikować (linki FB wygasają).
export async function downloadVideo(url) {
  const { buf, type } = await fetchLimited(url, MAX_VIDEO, 'wideo');
  return { ...saveMedia(buf, type.startsWith('video/') ? type : 'video/mp4'), size: buf.length };
}

export function saveMedia(buf, mime) {
  const file = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${EXT[mime] || 'jpg'}`;
  fs.writeFileSync(path.join(MEDIA_DIR, file), buf);
  return { file, mime };
}

export async function sendMessage(psid, text) {
  return graph('POST', 'me/messages', {
    body: new URLSearchParams({
      recipient: JSON.stringify({ id: psid }),
      messaging_type: 'RESPONSE',
      message: JSON.stringify({ text }),
    }),
  });
}

// Zdjęcie w wiadomości na Messengerze (plik z dysku panelu).
export async function sendImage(psid, file, mime) {
  const form = new FormData();
  form.append('recipient', JSON.stringify({ id: psid }));
  form.append('messaging_type', 'RESPONSE');
  form.append('message', JSON.stringify({ attachment: { type: 'image', payload: { is_reusable: false } } }));
  form.append('filedata', new Blob([fs.readFileSync(path.join(MEDIA_DIR, file))], { type: mime || 'image/jpeg' }), file);
  return graph('POST', 'me/messages', { body: form });
}

async function uploadPhoto(file, mime, { published, caption } = {}) {
  const form = new FormData();
  const buf = fs.readFileSync(path.join(MEDIA_DIR, file));
  form.append('source', new Blob([buf], { type: mime || 'image/jpeg' }), file);
  form.append('published', published ? 'true' : 'false');
  if (caption) form.append('message', caption);
  return graph('POST', `${PAGE_ID()}/photos`, { body: form });
}

// Rozmowa z daną osobą w skrzynce strony: link do niej na Facebooku + imię uczestnika.
export async function getConversationInfo(psid) {
  const r = await graph('GET', `${PAGE_ID()}/conversations`, {
    params: { platform: 'messenger', user_id: psid, fields: 'link,updated_time,participants' },
  });
  const conv = (r.data || [])[0];
  if (!conv) return { link: null, name: null };
  const link = conv.link ? (conv.link.startsWith('http') ? conv.link : `https://www.facebook.com${conv.link}`) : null;
  const name = conv.participants?.data?.find((p) => String(p.id) === String(psid))?.name || null;
  return { link, name };
}

// Ostatnie wiadomości wysłane przez stronę do tej osoby (także ręcznie ze skrzynki Facebooka).
export async function getPageReplies(psid) {
  const r = await graph('GET', `${PAGE_ID()}/conversations`, {
    params: { platform: 'messenger', user_id: psid, fields: 'messages.limit(20){message,from,created_time}' },
    signal: AbortSignal.timeout(8000),
  });
  return (r.data?.[0]?.messages?.data || []).filter((m) => m.from && String(m.from.id) !== String(psid))
    .map((m) => ({ text: m.message || '', at: Date.parse(m.created_time) || 0 }));
}

// Poprawia treść już opublikowanego posta na stronie.
export async function editPost(postId, text) {
  return graph('POST', postId, { body: new URLSearchParams({ message: text }) });
}

// Numer profilu strony, pod który Facebook sam przekierowuje posty. Adres „strona_post” (samo ID z API) działa tylko
// na komputerze – na telefonie kończy się logowaniem albo komunikatem „materiał niedostępny”.
const PROFILE_ID = () => process.env.FB_PROFILE_ID || '100064651723961';
export const postUrlBase = () => `https://www.facebook.com/${PROFILE_ID()}/posts/`;
export function postUrl(postId) {
  const m = /^\d+_(\d+)$/.exec(String(postId || ''));
  return m ? postUrlBase() + m[1] : null;
}

// Usuwa post strony z Facebooka (np. post puszczony przez automat, który jednak nie powinien wisieć).
export async function deletePost(postId) {
  return graph('DELETE', postId);
}

// Stały link do opublikowanego posta (do wiadomości z podziękowaniem).
export async function getPermalink(postId) {
  const url = postUrl(postId);
  if (url) return url;
  try {
    const r = await graph('GET', postId, { params: { fields: 'permalink_url' } });
    if (r.permalink_url) return r.permalink_url.startsWith('/') ? `https://www.facebook.com${r.permalink_url}` : r.permalink_url;
  } catch (err) {
    console.warn('[Publikacja] brak permalink_url:', err.message);
  }
  return `https://www.facebook.com/${postId}`;
}

// Szuka na stronie posta o tej treści, dodanego od podanej chwili. Zwraca { id, at } albo null; rzuca błąd, gdy nie da się sprawdzić.
const plain = (t) => String(t || '').normalize('NFC').replace(/\s+/g, ' ').trim();
export async function findPost(text, since, skip = () => false) {
  const wanted = plain(text);
  if (!wanted) return null;
  const params = { fields: 'id,message,created_time', since: String(Math.floor(since / 1000)), limit: '100' };
  const r = await graph('GET', `${PAGE_ID()}/posts`, { params });
  const hit = (r.data || []).find((p) => plain(p.message) === wanted && !skip(p.id));
  return hit ? { id: hit.id, at: Date.parse(hit.created_time) || Date.now() } : null;
}

// Publikuje post na stronie: sam tekst, jedno zdjęcie z opisem albo kilka zdjęć w jednym poście.
export async function publishPost({ text, images, video }) {
  if (video) return publishVideo({ text, video });
  if (!images || images.length === 0) {
    const r = await graph('POST', `${PAGE_ID()}/feed`, { body: new URLSearchParams({ message: text }) });
    return r.id;
  }
  if (images.length === 1) {
    const r = await uploadPhoto(images[0].file, images[0].mime, { published: true, caption: text });
    return r.post_id || r.id;
  }
  const ids = [];
  for (const img of images) {
    const r = await uploadPhoto(img.file, img.mime, { published: false });
    ids.push(r.id);
  }
  const body = new URLSearchParams({ message: text });
  ids.forEach((id, i) => body.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: id })));
  const r = await graph('POST', `${PAGE_ID()}/feed`, { body });
  return r.id;
}

// Post z wideo: wysyłamy plik z dysku (albo – dla starszych zgłoszeń – link z Messengera) na /{strona}/videos.
async function publishVideo({ text, video }) {
  const url = new URL(`https://graph-video.facebook.com/${process.env.FB_GRAPH_VERSION || 'v24.0'}/${PAGE_ID()}/videos`);
  url.searchParams.set('access_token', TOKEN());
  const form = new FormData();
  if (text) form.append('description', text);
  if (video.file && fs.existsSync(path.join(MEDIA_DIR, video.file))) {
    const buf = fs.readFileSync(path.join(MEDIA_DIR, video.file));
    form.append('source', new Blob([buf], { type: video.mime || 'video/mp4' }), video.file);
  } else if (video.url) {
    form.append('file_url', video.url);
  } else {
    throw new Error('Brak pliku wideo do publikacji');
  }
  const res = await fetch(url, { method: 'POST', body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(`Facebook (wideo): ${json.error?.message || `HTTP ${res.status}`}`);
  return json.post_id || json.id;
}
