// Spotted Koszalin – panel moderacji. Start: npm start
import express from 'express';
import sharp from 'sharp';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, DATA_DIR, MEDIA_DIR, getSubmission, updateSubmission, parseRow, deleteSubmissionsWhere } from './db.js';
import { getSettings, saveSettings, getPresets, fillDeletedTemplate } from './settings.js';
import { aiEnabled, AI_MODEL, AI_MODEL_FOLLOWUP } from './ai.js';
import { versionsFor } from './versions.js';
import { fbEnabled, verifySignature, saveMedia, diagnose, editPost, deletePost, postUrlBase } from './facebook.js';
import { refreshAdTalk, listOpenThreads, getThread, upsertThread, sendAndLog, logMessage, deleteMessagesWhere } from './threads.js';
import { handleWebhook, addToInbox, createSubmission } from './inbox.js';
import { nextSlot, reflowQueue, startWorkers, stopWorkers, urgentSlot, reflowFrom, URGENT_CATEGORIES, AI_WAIT_SECONDS } from './scheduler.js';
import { seedDemo } from './demo-seed.js';
import { renderRedaction } from './redact.js';
import { searchMailbox, personDetail, refreshPersonFromFacebook } from './mailbox.js';
import { logDecision, forgetDecision, getStats } from './stats.js';
import { jobVersions, forgetJob, cleanupJobs } from './jobs.js';
import { siteEnabled, listJobs, jobAction, updateJob, deleteJob, pendingJobsCount, startSitePolling } from './site.js';
import * as sec from './security.js';
import { revokeSession, sessionRevoked } from './guard.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------- Hasło i sesja ----------
let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  if (IS_PROD) {
    console.error('BŁĄD: ustaw zmienną ADMIN_PASSWORD (hasło do panelu).');
    process.exit(1);
  }
  ADMIN_PASSWORD = 'spotted';
  console.warn('UWAGA: brak ADMIN_PASSWORD – lokalnie używam hasła „spotted”.');
}
const secretFile = path.join(DATA_DIR, '.session-secret');
const strongSecret = (s) => (s && s.trim().length >= 32 ? s : null);
if (process.env.SESSION_SECRET && !strongSecret(process.env.SESSION_SECRET)) {
  console.warn('UWAGA: SESSION_SECRET jest za krótki (min. 32 znaki) – używam losowego z pliku.');
}
const SESSION_SECRET = strongSecret(process.env.SESSION_SECRET) || (fs.existsSync(secretFile) && strongSecret(fs.readFileSync(secretFile, 'utf8'))
  || (() => { const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(secretFile, s, { mode: 0o600 }); return s; })());
// „Wyloguj wszystkie urządzenia”: nowy losowy dodatek do sekretu unieważnia wszystkie stare ciasteczka.
const epochFile = path.join(DATA_DIR, '.session-epoch');
let SESSION_EPOCH = fs.existsSync(epochFile) ? fs.readFileSync(epochFile, 'utf8') : '';
function rotateSessions() {
  SESSION_EPOCH = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(epochFile, SESSION_EPOCH, { mode: 0o600 });
}
if (IS_PROD && ADMIN_PASSWORD.length < 15) {
  console.warn('UWAGA: hasło ADMIN_PASSWORD jest krótkie (mniej niż 15 znaków) – ustaw dłuższe, losowe hasło.');
}

const sign = (v) => crypto.createHmac('sha256', SESSION_SECRET + SESSION_EPOCH).update(v).digest('hex');
// Zalogowane urządzenie (np. iPhone) pamięta logowanie przez 180 dni, a każde użycie panelu przedłuża ten czas.
const SESSION_DAYS = 180;
// Token: czas-identyfikator.podpis. Identyfikator zostaje ten sam przy przedłużaniu, więc „Wyloguj” unieważnia całą sesję.
function makeToken(prefix = '', ms = SESSION_DAYS * 24 * 3600 * 1000, sid = crypto.randomBytes(12).toString('hex')) {
  const body = `${Date.now() + ms}-${sid}`;
  return `${prefix}${body}.${sign(prefix + body)}`;
}
const tokenId = (t) => { const body = String(t).split('.')[0]; return body.split('-')[1] || body; }; // starsze tokeny nie mają identyfikatora
// Zwraca czas wygaśnięcia ważnego tokenu albo 0.
function validToken(t, prefix = '') {
  if (!t || !t.startsWith(prefix)) return 0;
  const [body, sig] = t.slice(prefix.length).split('.');
  if (!/^\d{1,16}(-[0-9a-f]{24})?$/.test(body || '') || !/^[0-9a-f]{64}$/.test(sig || '')) return 0;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(prefix + body)))) return 0;
  const exp = Number(body.split('-')[0]);
  return exp > Date.now() ? exp : 0;
}
const cookieFlags = `; Path=/; HttpOnly; SameSite=Strict${IS_PROD ? '; Secure' : ''}`;
const sessionCookie = (sid) => `sk_session=${makeToken('', undefined, sid)}${cookieFlags}; Max-Age=${SESSION_DAYS * 24 * 3600}`;
function getCookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '='));
  try { return m ? decodeURIComponent(m.slice(name.length + 1)) : null; } catch { return null; }
}
const requireAuth = (req, res, next) => {
  const token = getCookie(req, 'sk_session');
  const exp = validToken(token);
  if (exp && !sessionRevoked(tokenId(token))) {
    // Przedłużamy zapamiętanie, gdy od wydania minął tydzień.
    if (exp - Date.now() < (SESSION_DAYS - 7) * 24 * 3600 * 1000) {
      const sid = tokenId(token);
      res.append('Set-Cookie', sessionCookie(/^[0-9a-f]{24}$/.test(sid) ? sid : undefined));
    }
    return next();
  }
  if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) return res.status(401).json({ error: 'Zaloguj się' });
  return res.redirect('/login');
};

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// ---------- Nagłówki bezpieczeństwa ----------
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': CSP,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  if (IS_PROD) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// Żądania zmieniające coś w panelu muszą pochodzić z samego panelu (ochrona przed CSRF).
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.path === '/webhook') return next();
  const origin = req.get('origin');
  if (!origin) return next(); // starsze przeglądarki / formularze bez Origin – chroni SameSite=Strict
  let host;
  try { host = new URL(origin).host; } catch { host = ''; }
  if (host && host === req.get('host')) return next();
  console.warn(`[Bezpieczeństwo] odrzucono żądanie ${req.method} ${req.path} z obcej strony: ${origin.slice(0, 200)} (z ${req.ip})`);
  return res.status(403).json({ error: 'Żądanie z obcej strony zostało zablokowane.' });
});

// Porównanie w stałym czasie (skróty mają równą długość, więc czas nic nie zdradza).
const sha = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
const sameSecret = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// ---------- Webhook Facebooka (publiczny) ----------
app.get('/webhook', (req, res) => {
  const challenge = String(req.query['hub.challenge'] ?? '');
  const ok = req.query['hub.mode'] === 'subscribe' && process.env.FB_VERIFY_TOKEN && /^\d{1,40}$/.test(challenge)
    && sameSecret(req.query['hub.verify_token'], process.env.FB_VERIFY_TOKEN);
  if (ok) return res.status(200).type('text/plain').send(challenge);
  return res.sendStatus(403);
});
app.post('/webhook', express.raw({ type: '*/*', limit: '5mb' }), (req, res) => {
  if (!verifySignature(req.body, req.get('x-hub-signature-256'))) {
    console.warn(`[Webhook] odrzucono – zły podpis (z ${req.ip})`);
    return res.sendStatus(403);
  }
  res.sendStatus(200); // Facebook wymaga szybkiej odpowiedzi, przetwarzamy po fakcie
  let body;
  try { body = JSON.parse(req.body.toString('utf8')); } catch { return; }
  handleWebhook(body).catch((e) => console.error('[Webhook]', e));
});

app.get('/health', (_req, res) => res.json({ ok: true, uptime_s: Math.round(process.uptime()) }));

// ---------- Publiczne strony (wymagane przez Meta) ----------
const PAGES_DIR = path.join(here, '..', 'public-pages');
const publicPage = (file) => (_req, res) => res.sendFile(path.join(PAGES_DIR, file));
app.get(['/polityka-prywatnosci', '/privacy'], publicPage('polityka-prywatnosci.html'));
app.get(['/usuwanie-danych', '/data-deletion'], publicPage('usuwanie-danych.html'));
app.get('/strony.css', publicPage('strony.css'));
app.get('/logo.jpg', publicPage('logo.jpg'));
app.get('/logo-white.svg', publicPage('logo-white.svg'));
app.get('/favicon.png', publicPage('favicon.png'));
app.get(['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'], publicPage('apple-touch-icon.png'));
// Aplikacja na telefon (PWA): manifest i ikony muszą być dostępne przed zalogowaniem.
app.get('/manifest.webmanifest', (_req, res) => res.type('application/manifest+json').set('Cache-Control', 'no-cache').sendFile(path.join(PAGES_DIR, 'manifest.webmanifest')));
app.get(['/icon-192.png', '/icon-512.png'], (req, res) => res.sendFile(path.join(PAGES_DIR, req.path.slice(1))));

// ---------- Logowanie ----------
// Limit prób: 3 błędne próby (hasło, kod albo passkey) z jednego adresu IP = blokada na 15 minut.
// Do tego bezpiecznik dla ataku z wielu adresów naraz: 50 błędów w godzinę = logowanie wstrzymane na 15 minut
// (zalogowane już urządzenia działają dalej).
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_IP = 3;
const LOGIN_MAX_GLOBAL = 50;
const loginFails = new Map(); // ip -> { count, first, blockedUntil }
let globalFails = [];
let globalBlockedUntil = 0;
// IPv6: jeden dom ma całą podsieć /64, więc liczymy ją jako jeden adres.
function ipKey(ip) {
  const s = String(ip || '');
  if (!s.includes(':') || s.includes('.')) return s;
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${full.slice(0, 4).map((x) => parseInt(x || '0', 16).toString(16)).join(':')}::/64`;
}
// Passkeya nie da się zgadnąć, więc wspólna blokada (atak na hasło z wielu adresów) go nie dotyczy.
function loginBlocked(rawIp, { passkey = false } = {}) {
  const ip = ipKey(rawIp);
  const now = Date.now();
  if (!passkey && globalBlockedUntil > now) return globalBlockedUntil;
  const f = loginFails.get(ip);
  return f?.blockedUntil > now ? f.blockedUntil : 0;
}
function noteLoginFail(rawIp, what = 'błędne hasło') {
  const ip = ipKey(rawIp);
  const now = Date.now();
  let f = loginFails.get(ip);
  if (!f || now - f.first > LOGIN_WINDOW_MS) f = { count: 0, first: now, blockedUntil: 0 };
  f.count += 1;
  if (f.count >= LOGIN_MAX_PER_IP) f.blockedUntil = now + LOGIN_WINDOW_MS;
  loginFails.set(ip, f);
  globalFails = globalFails.filter((t) => now - t < 3600_000);
  globalFails.push(now);
  if (globalFails.length >= LOGIN_MAX_GLOBAL) {
    globalBlockedUntil = now + LOGIN_WINDOW_MS;
    globalFails = [];
    console.warn('[Bezpieczeństwo] bardzo dużo błędnych logowań – logowanie wstrzymane na 15 minut');
  }
  console.warn(`[Bezpieczeństwo] ${what} z ${ip} (${f.count}. próba)${f.blockedUntil ? ' – zablokowano na 15 min' : ''}`);
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of loginFails) if (now - f.first > LOGIN_WINDOW_MS && !(f.blockedUntil > now)) loginFails.delete(ip);
}, 10 * 60 * 1000).unref();

const LOGIN_HTML = fs.readFileSync(path.join(here, '..', 'public', 'login.html'), 'utf8');
const LOGIN_ERRORS = {
  blocked: 'Za dużo nieudanych prób. Spróbuj ponownie za 15 minut.',
  1: 'Nie udało się zalogować. Sprawdź hasło, a jeśli masz passkey – użyj przycisku „Zaloguj passkeyem”.',
  code: 'Nieprawidłowy kod.',
  expired: 'Minęło za dużo czasu – wpisz hasło jeszcze raz.',
};
// Adres panelu do sprawdzania passkeyów. Na serwerze stały; lokalnie z adresu w przeglądarce.
const PANEL_ORIGIN = process.env.PANEL_ORIGIN || (IS_PROD ? 'https://panel.spottedkoszalin.pl' : '');
function rp(req) {
  const origin = PANEL_ORIGIN || `${req.protocol}://${req.get('host')}`;
  return { origin, rpID: new URL(origin).hostname };
}
function loggedIn(req, res, how) {
  loginFails.delete(ipKey(req.ip));
  console.log(`[Bezpieczeństwo] zalogowano z ${req.ip} (${how})`);
  res.append('Set-Cookie', sessionCookie());
  res.append('Set-Cookie', `sk_pre=${cookieFlags}; Max-Age=0`);
}
// Skrypty strony logowania muszą być dostępne przed zalogowaniem.
for (const f of ['login.js', 'webauthn.js']) app.get(`/${f}`, (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(here, '..', 'public', f)));
const PRE = 'pre.'; // „hasło już podane, czekamy na kod” – ważne 5 minut
app.get('/login', (req, res) => {
  const step = req.query.step === 'code' && validToken(getCookie(req, 'sk_pre'), PRE) ? 'code' : 'password';
  const msg = LOGIN_ERRORS[req.query.error] || '';
  res.set('Cache-Control', 'no-store').type('html').send(LOGIN_HTML
    .replace('<body data-step="password" data-passkeys="0">', `<body data-step="${step}" data-passkeys="${sec.hasPasskeys() ? 1 : 0}">`)
    .replace('<div class="err" id="err"></div>', msg ? `<div class="err" id="err" style="display:block">${msg}</div>` : '<div class="err" id="err"></div>'));
});
app.post('/login', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
  const ip = req.ip;
  if (loginBlocked(ip)) return res.redirect('/login?error=blocked');
  const ok = sameSecret(req.body?.password, ADMIN_PASSWORD);
  // Gdy panel wymaga passkeya, dobre hasło wygląda z zewnątrz tak samo jak złe – nie potwierdzamy trafienia.
  if (!ok || (!sec.totpEnabled() && sec.secondFactorRequired())) {
    noteLoginFail(ip);
    await new Promise((r) => setTimeout(r, 1000));
    return res.redirect(loginBlocked(ip) ? '/login?error=blocked' : '/login?error=1');
  }
  if (sec.totpEnabled()) {
    res.append('Set-Cookie', `sk_pre=${makeToken(PRE, 5 * 60_000)}${cookieFlags}; Max-Age=300`);
    return res.redirect('/login?step=code');
  }
  loggedIn(req, res, 'hasło');
  res.redirect('/');
});
app.post('/login/code', express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
  const ip = req.ip;
  if (loginBlocked(ip)) return res.redirect('/login?error=blocked');
  if (!validToken(getCookie(req, 'sk_pre'), PRE)) return res.redirect('/login?error=expired');
  const how = sec.verifySecondStep(req.body?.code);
  if (!how) {
    noteLoginFail(ip, 'błędny kod');
    await new Promise((r) => setTimeout(r, 1000));
    return res.redirect(loginBlocked(ip) ? '/login?error=blocked' : '/login?step=code&error=code');
  }
  if (how === 'recovery') console.warn(`[Bezpieczeństwo] użyto kodu awaryjnego (z ${ip}), zostało ${sec.summary().recoveryLeft}`);
  loggedIn(req, res, how === 'recovery' ? 'hasło + kod awaryjny' : 'hasło + kod');
  res.redirect('/');
});
const passkeyAsks = new Map(); // adres -> { n, since } – najwyżej 20 próśb na minutę
app.post('/login/passkey/options', async (req, res) => {
  const k = ipKey(req.ip);
  let q = passkeyAsks.get(k);
  if (!q || Date.now() - q.since > 60_000) q = { n: 0, since: Date.now() };
  q.n += 1;
  passkeyAsks.set(k, q);
  if (passkeyAsks.size > 5000) passkeyAsks.clear();
  if (q.n > 20) return res.status(429).json({ error: 'Za dużo prób – poczekaj minutę.' });
  if (loginBlocked(req.ip, { passkey: true })) return res.status(429).json({ error: LOGIN_ERRORS.blocked });
  if (!sec.hasPasskeys()) return res.status(400).json({ error: 'Nie dodano jeszcze żadnego passkeya. Zaloguj się hasłem i dodaj go w Ustawieniach.' });
  res.set('Cache-Control', 'no-store').json(await sec.passkeyLoginOptions(rp(req).rpID));
});
app.post('/login/passkey', express.json({ limit: '20kb' }), async (req, res) => {
  const ip = req.ip;
  if (loginBlocked(ip, { passkey: true })) return res.status(429).json({ error: LOGIN_ERRORS.blocked });
  try {
    const name = await sec.passkeyLoginVerify({ response: req.body?.response, challengeId: req.body?.challengeId, ...rp(req) });
    loggedIn(req, res, `passkey „${name}”`);
    res.json({ ok: true });
  } catch (e) {
    noteLoginFail(ip, `nieudany passkey (${e.message})`);
    res.status(400).json({ error: e.message || 'Nie udało się zalogować passkeyem.' });
  }
});
app.post('/logout', (req, res) => {
  const token = getCookie(req, 'sk_session');
  const exp = validToken(token);
  if (exp) revokeSession(tokenId(token), exp); // skopiowane ciasteczko też przestaje działać
  res.setHeader('Set-Cookie', `sk_session=${cookieFlags}; Max-Age=0`);
  res.redirect('/login');
});

// ---------- Wszystko poniżej wymaga zalogowania ----------
app.use(requireAuth);
// Wylogowuje wszystkie urządzenia (np. gdy zgubisz telefon albo podejrzewasz, że ktoś zna hasło).
app.post('/logout-all', (req, res) => {
  rotateSessions();
  console.warn(`[Bezpieczeństwo] wylogowano wszystkie urządzenia (z ${req.ip})`);
  res.setHeader('Set-Cookie', `sk_session=${cookieFlags}; Max-Age=0`);
  res.redirect('/login');
});
app.use(express.json({ limit: '40mb' }));
// Dane z /api zawsze świeże i nigdy w pamięci przeglądarki (także sekret i kody awaryjne).
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// ---------- Ustawienia bezpieczeństwa: passkey i kody ----------
// Każda zmiana zabezpieczeń wymaga potwierdzenia: kodu z aplikacji, a gdy kody są wyłączone – hasła do panelu.
// Sama skradziona sesja (odblokowany telefon, skopiowane ciasteczko) nie wystarczy. Limit prób jak przy logowaniu.
const needCode = async (req, res) => {
  if (loginBlocked(req.ip, { passkey: true })) { res.status(429).json({ error: LOGIN_ERRORS.blocked }); return true; }
  const totp = sec.totpEnabled();
  const given = String((totp ? req.body?.code : req.body?.password) || '');
  if (given && (totp ? sec.verifySecondStep(given) : sameSecret(given, ADMIN_PASSWORD))) return false;
  if (given) {
    noteLoginFail(req.ip, totp ? 'błędny kod w ustawieniach' : 'błędne hasło w ustawieniach');
    await new Promise((r) => setTimeout(r, 1000));
  }
  res.status(403).json({ error: totp ? 'Podaj aktualny kod z aplikacji „Hasła” (albo kod awaryjny).' : 'Podaj hasło do panelu, żeby zmienić zabezpieczenia.', needCode: true });
  return true;
};
// Po włączeniu nowego zabezpieczenia wylogowujemy wszystkie inne urządzenia, to zostaje zalogowane.
function kickOthers(req, res) {
  rotateSessions();
  res.append('Set-Cookie', sessionCookie());
  console.warn(`[Bezpieczeństwo] zmiana zabezpieczeń z ${req.ip} – inne urządzenia wylogowane`);
}
app.get('/api/security', (_req, res) => res.json(sec.summary()));
app.post('/api/security/totp/setup', async (req, res) => {
  if (sec.totpEnabled()) return res.status(400).json({ error: 'Kody są już włączone.' });
  if (await needCode(req, res)) return;
  res.json(await sec.startTotpSetup());
});
app.post('/api/security/totp/enable', (req, res) => {
  try {
    const codes = sec.confirmTotpSetup(req.body?.code);
    kickOthers(req, res);
    console.warn(`[Bezpieczeństwo] włączono kody z aplikacji (z ${req.ip})`);
    res.json({ ok: true, recoveryCodes: codes });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/security/totp/disable', async (req, res) => {
  if (await needCode(req, res)) return;
  sec.disableTotp();
  kickOthers(req, res);
  console.warn(`[Bezpieczeństwo] wyłączono kody z aplikacji (z ${req.ip})`);
  res.json({ ok: true });
});
app.post('/api/security/recovery', async (req, res) => {
  if (!sec.totpEnabled()) return res.status(400).json({ error: 'Najpierw włącz kody z aplikacji.' });
  if (await needCode(req, res)) return;
  console.warn(`[Bezpieczeństwo] nowe kody awaryjne (z ${req.ip})`);
  res.json({ recoveryCodes: sec.regenerateRecoveryCodes() });
});
app.post('/api/security/passkey/options', async (req, res) => {
  if (await needCode(req, res)) return;
  res.json(await sec.passkeyRegisterOptions(rp(req).rpID));
});
app.post('/api/security/passkey', async (req, res) => {
  try {
    await sec.passkeyRegisterVerify({ response: req.body?.response, challengeId: req.body?.challengeId, name: req.body?.name, ...rp(req) });
    kickOthers(req, res);
    console.warn(`[Bezpieczeństwo] dodano passkey (z ${req.ip})`);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message || 'Nie udało się dodać passkeya.' }); }
});
app.post('/api/security/passkey/:id/delete', async (req, res) => {
  if (await needCode(req, res)) return;
  try { sec.removePasskey(req.params.id); } catch (e) { return res.status(404).json({ error: e.message }); }
  kickOthers(req, res);
  console.warn(`[Bezpieczeństwo] usunięto passkey (z ${req.ip})`);
  res.json({ ok: true });
});
app.use('/media', express.static(MEDIA_DIR, { setHeaders: (res) => res.set('Cache-Control', 'private, max-age=3600') }));
app.use(express.static(path.join(here, '..', 'public'), { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

const LISTS = {
  new: "status = 'new' ORDER BY created_at ASC",
  queued: "status IN ('queued','publishing') ORDER BY scheduled_at ASC",
  published: "status = 'published' ORDER BY published_at DESC LIMIT 100",
  failed: "status = 'failed' ORDER BY id DESC",
  rejected: "status IN ('rejected','handled') ORDER BY decided_at DESC LIMIT 100",
  // Tylko odrzucone samodzielnie przez automat (leki, odesłane na grupę).
  rejected_auto: "status = 'rejected' AND (',' || flags || ',' LIKE '%,auto_grupa,%' OR ',' || flags || ',' LIKE '%,auto_leki,%' OR ',' || flags || ',' LIKE '%,auto_praca,%') ORDER BY decided_at DESC LIMIT 200",
  // „Odrzucone i automat”: co nie poszło na stronę (bez „obsłużonych ręcznie” – to już zdecydowane).
  closed: "status IN ('rejected','commercial','conversation') ORDER BY decided_at DESC LIMIT 100",
  // Posty puszczone przez automat (także wstrzymane przez moderatora).
  auto_posts: "(',' || flags || ',' LIKE '%,auto,%' OR ',' || flags || ',' LIKE '%,auto_stopped,%') ORDER BY decided_at DESC LIMIT 200",
  commercial: "status = 'commercial' ORDER BY decided_at DESC LIMIT 200",
  // Wszystko, co puścił automat (także wycofane przez moderatora i usunięte z FB).
  auto: "(',' || flags || ',') LIKE '%,auto%' ORDER BY decided_at DESC LIMIT 200",
};

// Koszt AI od wybranej chwili (?from=znacznik czasu w ms), np. „od czwartku rano”.
app.get('/api/cost', (req, res) => {
  const from = Number(req.query.from) || Date.now() - 7 * 24 * 3600 * 1000;
  const r = db.prepare('SELECT COALESCE(SUM(ai_cost_usd),0) AS usd, COUNT(*) AS n FROM submissions WHERE created_at >= ?').get(from);
  res.json({ from, usd: r.usd, submissions: r.n });
});

// Licznik dzienny (czas polski): ile wiadomości przyszło, ile załatwiono i ile z tego puścił automat. Najnowszy dzień pierwszy.
app.get('/api/daily', (_req, res) => {
  const dayFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }); // RRRR-MM-DD
  const today = dayFmt.format(Date.now());
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - i);
    return { day: d.toISOString().slice(0, 10), received: 0, processed: 0, auto: 0 };
  });
  const byDay = new Map(days.map((d) => [d.day, d]));
  const since = Date.now() - 8 * 24 * 3600 * 1000;
  const rows = db.prepare(`SELECT created_at, decided_at, status, flags FROM submissions
    WHERE source = 'facebook' AND (created_at > ? OR decided_at > ?)`).all(since, since);
  for (const r of rows) {
    const got = byDay.get(dayFmt.format(r.created_at));
    if (got) got.received++;
    if (!r.decided_at || r.status === 'new') continue;
    const done = byDay.get(dayFmt.format(r.decided_at));
    if (!done) continue;
    done.processed++;
    if (String(r.flags || '').split(',').some((f) => ['auto', 'auto_grupa', 'auto_leki', 'auto_praca', 'auto_cennik'].includes(f))) done.auto++;
  }
  res.json(days);
});

// Zerowanie licznika kosztów AI w panelu (dane zgłoszeń zostają, liczymy tylko od tej chwili).
const costResetAt = () => Number(db.prepare("SELECT value FROM settings WHERE key = 'cost_reset_at'").get()?.value) || 0;
app.post('/api/cost/reset', (_req, res) => {
  db.prepare("INSERT INTO settings (key, value) VALUES ('cost_reset_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Date.now()));
  res.json({ ok: true });
});

// Koszty liczone osobno dla dwóch okresów (czas polski): Opus 1–22 grudnia 2026 (zamknięty) i Sonnet od 23 grudnia 2026.
const OPUS_FROM = Date.parse('2026-12-01T00:00:00+01:00');
const SONNET_FROM = Date.parse('2026-12-23T00:00:00+01:00');
function costPeriod(from, to = null) {
  const end = to ?? Date.now();
  const r = db.prepare('SELECT COALESCE(SUM(usd),0) AS usd, COALESCE(SUM(submission_id > 0),0) AS n, COALESCE(SUM(usd > 0 AND submission_id > 0),0) AS ai FROM ai_costs WHERE created_at >= ? AND created_at < ?').get(from, end);
  return { from, to, started: Date.now() >= from, usd: r.usd, count: r.n, ai: r.ai, days: Math.max(1, (end - from) / (24 * 3600 * 1000)) }; // poniżej doby nie zawyżamy średniej
}

app.get('/api/status', (_req, res) => {
  res.json({
    fb: fbEnabled(), ai: aiEnabled(), model: AI_MODEL, modelFollowup: AI_MODEL_FOLLOWUP, pageId: process.env.FB_PAGE_ID || null, postUrlBase: postUrlBase(), aiWaitSeconds: AI_WAIT_SECONDS,
    costs: { sonnet: costPeriod(Math.max(SONNET_FROM, costResetAt())), opus: costPeriod(OPUS_FROM, SONNET_FROM) },
    counts: {
      ...Object.fromEntries(Object.keys(LISTS).map((k) => [k,
        db.prepare(`SELECT COUNT(*) AS n FROM submissions WHERE ${LISTS[k].split(' ORDER BY')[0]}`).get().n])),
      conversations: db.prepare("SELECT COUNT(*) AS n FROM threads WHERE state = 'open'").get().n,
      // Przy zakładce „🤖 Auto” licznik = posty z automatu, które jeszcze czekają (można je wycofać).
      auto: db.prepare("SELECT COUNT(*) AS n FROM submissions WHERE status IN ('queued','publishing') AND (',' || flags || ',') LIKE '%,auto,%'").get().n,
      jobs: pendingJobsCount(),
    },
    site: siteEnabled(),
  });
});

app.get('/api/submissions', (req, res) => {
  const where = LISTS[req.query.status] || LISTS.new;
  // Imię: jeśli Facebook nie podał go przy wiadomości, bierzemy je z listy osób (uczestnicy rozmowy w skrzynce strony).
  const personName = db.prepare('SELECT name FROM people WHERE sender_id = ?');
  res.json(db.prepare(`SELECT * FROM submissions WHERE ${where}`).all().map(parseRow).map((sub) => (
    !sub.sender_name && sub.sender_id ? { ...sub, sender_name: personName.get(sub.sender_id)?.name || null } : sub)));
});

function load(req, res, allowed) {
  const sub = getSubmission(Number(req.params.id));
  if (!sub) { res.status(404).json({ error: 'Nie ma takiego zgłoszenia' }); return null; }
  if (allowed && !allowed.includes(sub.status)) {
    res.status(409).json({ error: `Zgłoszenie ma już status „${sub.status}” – odśwież panel.` });
    return null;
  }
  return sub;
}

async function reply(sub, text, kind = 'reply') {
  if (!text || !sub.sender_id || sub.source !== 'facebook') return 'pominięto (brak nadawcy z Facebooka)';
  const st = await sendAndLog(sub.sender_id, text, { kind, submissionId: sub.id });
  return st === 'wysłano' ? 'wysłano' : 'DEMO – nie wysłano (Facebook niepodłączony)';
}

app.post('/api/submissions/:id/approve', (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  const text = String(req.body.text ?? '').trim();
  const rawImages = Array.isArray(req.body.images) ? req.body.images.map(String) : [];
  const images = rawImages.filter((f) => !f.startsWith('video:'));
  const prevVideo = rawImages.find((f) => f.startsWith('video:'));
  if (prevVideo && req.body.video == null) req.body.video = Number(prevVideo.slice(6));
  // Zawsze bierzemy AKTUALNY plik (np. zakrytą wersję), nawet jeśli przeglądarka podała nazwę oryginału.
  let valid = [...new Set(images.map((f) => findAttachment(sub, f)?.att.file).filter(Boolean))];
  if (images.length && valid.length < images.length) {
    return res.status(409).json({ error: 'Nie znaleziono zaznaczonego zdjęcia – odśwież panel i zatwierdź jeszcze raz. Nic nie zostało opublikowane.' });
  }
  // Wideo: Facebook nie łączy wideo ze zdjęciami w jednym poście – gdy wybrano wideo, publikujemy samo wideo z opisem.
  if (req.body.video != null) {
    const v = (sub.attachments || []).findIndex((a) => a.type === 'video' && (a.file || a.url));
    const idx = Number(req.body.video);
    const pick = (sub.attachments || [])[idx]?.type === 'video' ? idx : v;
    if (pick < 0) return res.status(409).json({ error: 'Nie znaleziono wideo – odśwież panel. Nic nie zostało opublikowane.' });
    valid = [`video:${pick}`];
  }
  if (!text && valid.length === 0) return res.status(400).json({ error: 'Post nie może być pusty.' });
  // Pilna pomoc (przeprowadzka, przeniesienie) wskakuje na początek kolejki.
  const urgent = URGENT_CATEGORIES.includes(sub.ai_result?.category);
  const when = req.body.now ? Date.now() : urgent ? urgentSlot() : nextSlot();
  updateSubmission(sub.id, {
    status: 'queued', final_text: text, final_images: valid, scheduled_at: when, decided_at: Date.now(), publish_error: null,
    flags: String(sub.flags || '').split(',').filter((f) => f && f !== 'author_edit').join(','),
  });
  if (urgent && !req.body.now) reflowFrom(sub.id);
  logDecision(sub, 'publish', { finalText: text });
  res.json({ ok: true, scheduled_at: when });
});

app.post('/api/submissions/:id/reject', async (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  let replyStatus = null;
  try {
    if (req.body.message) replyStatus = await reply(sub, String(req.body.message), 'auto_reject');
  } catch (err) {
    replyStatus = 'błąd: ' + err.message;
  }
  updateSubmission(sub.id, { status: 'rejected', decided_at: Date.now(), reply_sent: replyStatus });
  logDecision(sub, 'reject', { usedPreset: req.body.message ? 'odrzucenie' : null });
  res.json({ ok: true, reply: replyStatus });
});

app.post('/api/submissions/:id/commercial', async (req, res) => {
  const sub = load(req, res, ['new']);
  if (!sub) return;
  let replyStatus = null;
  try {
    if (req.body.message) replyStatus = await reply(sub, String(req.body.message), 'auto_commercial');
  } catch (err) {
    return res.status(502).json({ error: 'Nie udało się wysłać wiadomości: ' + err.message });
  }
  updateSubmission(sub.id, { status: 'commercial', decided_at: Date.now(), reply_sent: replyStatus });
  logDecision(sub, 'commercial', { usedPreset: req.body.message ? 'reklama' : null });
  res.json({ ok: true, reply: replyStatus });
});

app.post('/api/submissions/:id/handled', (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  updateSubmission(sub.id, { status: 'handled', decided_at: Date.now() });
  logDecision(sub, 'handled');
  res.json({ ok: true });
});

// „Rozmowa” – to nie post, tylko pytanie do admina → przenosimy do zakładki Rozmowy.
app.post('/api/submissions/:id/to-thread', (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  if (!sub.sender_id) return res.status(400).json({ error: 'To nie jest wiadomość z Facebooka – nie ma z kim rozmawiać.' });
  moveToThread(sub);
  logDecision(sub, 'conversation');
  res.json({ ok: true });
});

function moveToThread(sub, preset = null) {
  updateSubmission(sub.id, { status: 'conversation', decided_at: Date.now() });
  const cur = getThread(sub.sender_id);
  upsertThread(sub.sender_id, {
    state: 'open', reason: 'conversation', submission_id: sub.id, sender_name: sub.sender_name || cur?.sender_name || null,
    summary: sub.ai_result?.summary || null, last_in_at: sub.last_user_message_at,
    preset: preset || sub.ai_result?.suggested_preset || null,
  });
}

// Szybka odpowiedź: wysyła szablon (po ewentualnej edycji) i wykonuje jego akcję.
app.post('/api/submissions/:id/preset', async (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  const preset = getPresets().find((p) => p.id === String(req.body.presetId || ''));
  if (!preset) return res.status(404).json({ error: 'Nie ma takiego szablonu – odśwież panel.' });
  const text = String(req.body.text ?? preset.text).trim();
  const send = req.body.send !== false;
  let replyStatus = null;
  if (send && text) {
    if (sub.source === 'facebook' && sub.sender_id && Date.now() - sub.last_user_message_at > 24 * 3600 * 1000) {
      return res.status(409).json({ error: 'Minęło 24 h od wiadomości – Facebook nie pozwala już odpisać. Odznacz wysyłanie albo odpowiedz ze skrzynki.' });
    }
    try {
      replyStatus = await reply(sub, text, `preset_${preset.id}`);
    } catch (err) {
      return res.status(502).json({ error: 'Nie udało się wysłać: ' + err.message });
    }
  }
  if (preset.action === 'conversation') {
    if (!sub.sender_id) return res.status(400).json({ error: 'To nie jest wiadomość z Facebooka – nie ma z kim rozmawiać.' });
    moveToThread(sub, preset.id);
    logDecision(sub, 'conversation', { usedPreset: preset.id });
    updateSubmission(sub.id, { reply_sent: replyStatus });
  } else {
    updateSubmission(sub.id, { status: preset.action === 'commercial' ? 'commercial' : 'rejected', decided_at: Date.now(), reply_sent: replyStatus });
    logDecision(sub, preset.action === 'commercial' ? 'commercial' : 'reject', { usedPreset: preset.id });
  }
  res.json({ ok: true, reply: replyStatus, action: preset.action });
});

app.post('/api/submissions/:id/restore', (req, res) => {
  const sub = load(req, res, ['queued', 'rejected', 'handled', 'commercial', 'failed', 'conversation']);
  if (!sub) return;
  const flags = String(sub.flags || '').split(',').filter(Boolean).map((f) => (['auto', 'auto_grupa', 'auto_leki', 'auto_praca', 'auto_cennik'].includes(f) ? `${f}_stopped` : f)).join(',');
  // Przywrócenie nigdy nie uruchamia AI: gotowa ocena zostaje, a nieoceniona karta czeka na decyzję bez niej (jest „Oceń ponownie”).
  const ai = sub.ai_status === 'pending' ? { ai_status: 'skipped' } : {};
  updateSubmission(sub.id, { status: 'new', scheduled_at: null, flags, ...ai });
  forgetDecision(sub.id);
  if (sub.status === 'queued') reflowQueue();
  if (sub.status === 'conversation' && sub.sender_id) upsertThread(sub.sender_id, { state: 'closed' });
  res.json({ ok: true });
});

app.post('/api/submissions/:id/publish-now', (req, res) => {
  const sub = load(req, res, ['queued']);
  if (!sub) return;
  updateSubmission(sub.id, { scheduled_at: Date.now() });
  res.json({ ok: true });
});

// Wersje treści do suwaka na karcie (tworzone raz, potem z bazy).
app.post('/api/submissions/:id/versions', async (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  try {
    res.json(await versionsFor(sub.id));
  } catch (err) {
    console.error(`[Wersje] #${sub.id}:`, err.message);
    res.status(502).json({ error: 'Nie udało się zrobić wersji: ' + String(err.message).slice(0, 200) });
  }
});

app.post('/api/submissions/:id/reanalyze', (req, res) => {
  const sub = load(req, res, ['new']);
  if (!sub) return;
  const flags = [...new Set([...String(sub.flags || '').split(',').filter(Boolean), 'force_ai'])].join(',');
  updateSubmission(sub.id, { ai_status: 'pending', ai_error: null, flags });
  res.json({ ok: true });
});

app.post('/api/queue/reflow', (_req, res) => { reflowQueue(); res.json({ ok: true }); });

// Trwałe wyczyszczenie listy „Odrzucone” (odrzucone + obsłużone ręcznie): zgłoszenia, zdjęcia i powiązana historia.
app.post('/api/submissions/clear-rejected', (_req, res) => {
  const ids = db.prepare("SELECT id FROM submissions WHERE status IN ('rejected','handled')").all().map((r) => r.id);
  if (!ids.length) return res.json({ ok: true, deleted: 0 });
  const ph = ids.map(() => '?').join(',');
  deleteMessagesWhere(`submission_id IN (${ph})`, ...ids);
  const n = deleteSubmissionsWhere(`id IN (${ph})`, ...ids);
  db.prepare(`UPDATE threads SET submission_id = NULL WHERE submission_id IN (${ph})`).run(...ids);
  console.log(`[Czyszczenie] usunięto ${n} odrzuconych zgłoszeń`);
  res.json({ ok: true, deleted: n });
});

const settingsForClient = () => { const s = getSettings(); return { ...s, presets_list: getPresets(s) }; };
app.get('/api/settings', (_req, res) => res.json(settingsForClient()));
app.put('/api/settings', (req, res) => {
  try {
    const before = getSettings();
    const after = saveSettings(req.body || {});
    const changed = Object.keys(after).filter((k) => before[k] !== after[k]);
    if (changed.length) console.warn(`[Bezpieczeństwo] zmieniono ustawienia: ${changed.join(', ')} (z ${req.ip})`);
  } catch (err) {
    return res.status(400).json({ error: 'Nie zapisano: ' + err.message });
  }
  reflowQueue();
  res.json(settingsForClient());
});

// Testowa wiadomość z panelu (zanim podłączymy Facebooka).
app.post('/api/test-message', (req, res) => {
  const text = String(req.body.text || '').trim();
  const attachments = [];
  for (const img of (req.body.images || []).slice(0, 10)) {
    const mime = String(img.mime || '');
    if (!/^image\/(jpeg|png|gif|webp)$/.test(mime)) continue;
    attachments.push({ type: 'image', ...saveMedia(Buffer.from(String(img.data || ''), 'base64'), mime) });
  }
  if (!text && !attachments.length) return res.status(400).json({ error: 'Wpisz tekst lub dodaj zdjęcie.' });
  const id = addToInbox({ psid: null, text, attachments, hasVideo: false, ts: Date.now(), source: 'test', senderName: 'Test z panelu' });
  res.json({ ok: true, id });
});

// ---------- Rozmowy (wątki) ----------
app.get('/api/threads', (_req, res) => res.json(listOpenThreads()));

function loadThread(req, res) {
  const t = getThread(String(req.params.psid));
  if (!t) { res.status(404).json({ error: 'Nie ma takiej rozmowy' }); return null; }
  return t;
}

// Zdjęcie dołączone do odpowiedzi: zamieniamy na JPG (obrót z telefonu, max 2048 px), GIF zostaje jak jest.
async function replyImage(im) {
  const mime = String(im?.mime || '');
  const buf = Buffer.from(String(im?.data || ''), 'base64');
  if (!/^image\//.test(mime) || !buf.length) throw new Error('To nie jest zdjęcie.');
  if (buf.length > 15 * 1024 * 1024) throw new Error('Zdjęcie jest za duże (max 15 MB).');
  if (mime === 'image/gif') return saveMedia(buf, mime);
  const out = await sharp(buf).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
    .catch(() => { throw new Error('Nie umiem odczytać tego zdjęcia – zapisz je jako JPG lub PNG.'); });
  return saveMedia(out, 'image/jpeg');
}

app.post('/api/threads/:psid/reply', async (req, res) => {
  const t = loadThread(req, res);
  if (!t) return;
  const text = String(req.body.text || '').trim();
  const raw = Array.isArray(req.body.images) ? req.body.images : [];
  if (!text && !raw.length) return res.status(400).json({ error: 'Wpisz treść odpowiedzi albo dodaj zdjęcie.' });
  if (raw.length > 5) return res.status(400).json({ error: 'Naraz można wysłać najwyżej 5 zdjęć.' });
  if (!t.last_in_at || Date.now() - t.last_in_at > 24 * 3600 * 1000) {
    return res.status(409).json({ error: 'Minęło 24 h od ostatniej wiadomości tej osoby – Facebook nie pozwala już odpisać z panelu. Odpowiedz ze skrzynki strony.' });
  }
  try {
    const images = [];
    for (const im of raw) images.push(await replyImage(im));
    const st = await sendAndLog(t.sender_id, text, { kind: 'reply', submissionId: t.submission_id, images });
    upsertThread(t.sender_id, { last_out_at: Date.now() });
    res.json({ ok: true, status: st });
  } catch (err) {
    res.status(502).json({ error: 'Nie udało się wysłać: ' + err.message });
  }
});

// Zamyka naraz wszystkie otwarte rozmowy (historia wiadomości zostaje w „Skrzynce”).
app.post('/api/threads/close-all', (_req, res) => {
  const r = db.prepare("UPDATE threads SET state = 'closed', updated_at = ? WHERE state = 'open'").run(Date.now());
  res.json({ ok: true, closed: Number(r.changes) });
});

app.post('/api/threads/:psid/close', (req, res) => {
  const t = loadThread(req, res);
  if (!t) return;
  upsertThread(t.sender_id, { state: 'closed' });
  res.json({ ok: true });
});

app.post('/api/threads/:psid/reopen', (req, res) => {
  const t = loadThread(req, res);
  if (!t) return;
  upsertThread(t.sender_id, { state: 'open' });
  res.json({ ok: true });
});

// „To jednak post” – zamienia rozmowę w zgłoszenie do decyzji.
app.post('/api/threads/:psid/to-post', (req, res) => {
  const t = loadThread(req, res);
  if (!t) return;
  const linked = t.submission_id ? getSubmission(t.submission_id) : null;
  let id;
  if (linked && linked.status === 'conversation') {
    id = linked.id;
    const ai = { ...(linked.ai_result || {}), verdict: 'manual_check' };
    updateSubmission(id, { status: 'new', ai_result: ai, decided_at: null });
  } else {
    const since = linked ? Math.max(linked.decided_at || 0, linked.published_at || 0, linked.status === 'new' ? linked.last_user_message_at : 0)
      : (t.last_in_at || Date.now()) - 24 * 3600 * 1000; // bez powiązanego zgłoszenia: tylko ostatnia doba rozmowy
    const msgs = db.prepare("SELECT * FROM messages WHERE sender_id = ? AND direction = 'in' AND created_at > ? ORDER BY created_at")
      .all(t.sender_id, since).map((m) => ({ ...m, attachments: JSON.parse(m.attachments || '[]') }));
    if (!msgs.length) return res.status(400).json({ error: 'Brak nowych wiadomości od tej osoby.' });
    const atts = msgs.flatMap((m) => m.attachments).filter((a) => a.type !== 'sticker');
    id = createSubmission({
      psid: t.sender_id, text: msgs.map((m) => m.text).filter(Boolean).join('\n\n'), attachments: atts,
      hasVideo: atts.some((a) => a.type === 'video'), ts: msgs[msgs.length - 1].created_at, senderName: t.sender_name,
    });
    // Decyzję o tym poście podejmuje człowiek, nie automat.
    updateSubmission(id, { ai_status: 'done', ai_result: { verdict: 'manual_check', category: 'inne', summary: 'Przeniesione z Rozmów – zdecyduj ręcznie.', issues: [], suggested_text: '', image_notes: [], commercial_reason: '', suggested_preset: '' } });
  }
  upsertThread(t.sender_id, { state: 'closed', submission_id: id });
  res.json({ ok: true, id });
});

// ---------- Zakrywanie danych na zdjęciach ----------
// Zdjęcie szukamy po aktualnym pliku ALBO po oryginale (po zakryciu nazwa pliku się zmienia).
function findAttachment(sub, file) {
  const atts = sub.attachments || [];
  const i = atts.findIndex((a) => a.type === 'image' && (a.file === file || a.orig === file));
  return i < 0 ? null : { atts, i, att: atts[i] };
}

// Zapis zakrytej wersji (obraz wyrenderowany w przeglądarce). Oryginał zostaje do cofnięcia.
app.post('/api/submissions/:id/redact', async (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  const f = findAttachment(sub, String(req.body.file || ''));
  if (!f) return res.status(404).json({ error: 'Nie ma takiego zdjęcia.' });
  const boxes = Array.isArray(req.body.boxes) ? req.body.boxes.slice(0, 100) : [];
  if (!boxes.length) return res.status(400).json({ error: 'Nie ma nic do zakrycia.' });
  const orig = f.att.orig || f.att.file;
  // Zakrycie nakłada serwer na oryginał w pełnej rozdzielczości (telefony potrafiły zapisać miniaturkę).
  let buf;
  try {
    buf = await renderRedaction(path.join(MEDIA_DIR, path.basename(orig)), boxes);
  } catch (err) {
    return res.status(500).json({ error: 'Nie udało się zakryć zdjęcia: ' + err.message });
  }
  const saved = saveMedia(buf, 'image/jpeg');
  const origMime = f.att.origMime || f.att.mime;
  // Poprzednia zakryta wersja (nie oryginał) nie jest już potrzebna.
  if (f.att.orig && f.att.file !== f.att.orig) fs.rmSync(path.join(MEDIA_DIR, path.basename(f.att.file)), { force: true });
  f.atts[f.i] = { ...f.att, file: saved.file, mime: 'image/jpeg', orig, origMime, redacted: true, boxes };
  updateSubmission(sub.id, { attachments: f.atts });
  res.json({ ok: true, file: saved.file });
});

app.post('/api/submissions/:id/redact-revert', (req, res) => {
  const sub = load(req, res, ['new', 'failed']);
  if (!sub) return;
  const f = findAttachment(sub, String(req.body.file || ''));
  if (!f || !f.att.orig) return res.status(404).json({ error: 'To zdjęcie nie było zakrywane.' });
  fs.rmSync(path.join(MEDIA_DIR, path.basename(f.att.file)), { force: true });
  const { orig, origMime, redacted, boxes, ...rest } = f.att;
  f.atts[f.i] = { ...rest, file: orig, mime: origMime || 'image/jpeg' };
  updateSubmission(sub.id, { attachments: f.atts });
  res.json({ ok: true, file: orig });
});

// Poprawa treści już opublikowanego posta.
app.post('/api/submissions/:id/edit-published', async (req, res) => {
  const sub = load(req, res, ['published']);
  if (!sub) return;
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Treść nie może być pusta.' });
  try {
    if (fbEnabled() && !String(sub.fb_post_id).startsWith('DEMO')) await editPost(sub.fb_post_id, text);
    updateSubmission(sub.id, { final_text: text });
    console.warn(`[Bezpieczeństwo] poprawiono opublikowany post #${sub.id} (z ${req.ip})`);
    if (sub.sender_id) logMessage({ senderId: sub.sender_id, submissionId: sub.id, direction: 'out', kind: 'system', text: `✏️ Poprawiono opublikowany post:\n${text}` });
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: 'Facebook nie przyjął poprawki: ' + err.message });
  }
});

// Usunięcie opublikowanego posta z Facebooka (np. po automacie). Zgłoszenie zostaje w panelu jako „usunięte z FB”.
app.post('/api/submissions/:id/delete-published', async (req, res) => {
  const sub = load(req, res, ['published']);
  if (!sub) return;
  try {
    if (fbEnabled() && sub.fb_post_id && !String(sub.fb_post_id).startsWith('DEMO')) await deletePost(sub.fb_post_id);
    console.warn(`[Bezpieczeństwo] usunięto opublikowany post #${sub.id} (z ${req.ip})`);
    const flags = [...String(sub.flags || '').split(',').filter(Boolean), 'deleted'].join(',');
    updateSubmission(sub.id, { status: 'rejected', decided_at: Date.now(), flags, reply_sent: 'usunięto z Facebooka' });
    if (sub.sender_id) logMessage({ senderId: sub.sender_id, submissionId: sub.id, direction: 'out', kind: 'system', text: '🗑 Post usunięty z Facebooka przez moderatora.' });
    const notice = await notifyDeleted(sub);
    if (notice) updateSubmission(sub.id, { reply_sent: notice });
    res.json({ ok: true, notice });
  } catch (err) {
    res.status(502).json({ error: 'Facebook nie usunął posta: ' + err.message });
  }
});

// Informacja dla autora o usunięciu posta. Facebook pozwala pisać tylko do 24 h od OSTATNIEJ wiadomości tej osoby
// (każdej, nie tylko tej z postem). Nigdy nie rzuca błędu: post jest już usunięty.
async function notifyDeleted(sub) {
  if (sub.source !== 'facebook' || !sub.sender_id) return null;
  const text = fillDeletedTemplate(getSettings().template_deleted, sub.final_text || sub.original_text);
  if (!text) return null;
  const last = Math.max(sub.last_user_message_at || 0,
    db.prepare("SELECT MAX(created_at) AS t FROM messages WHERE sender_id = ? AND direction = 'in'").get(sub.sender_id)?.t || 0);
  if (Date.now() - last > 24 * 3600 * 1000) return 'autor nie dostał informacji – minęły 24 h od jego ostatniej wiadomości';
  try {
    const st = await sendAndLog(sub.sender_id, text, { kind: 'auto_deleted', submissionId: sub.id });
    return st === 'wysłano' ? 'autor dostał informację o usunięciu' : 'DEMO – nie wysłano informacji o usunięciu';
  } catch (err) {
    console.error(`[Usunięcie] #${sub.id} informacja dla autora nie wysłana:`, err.message);
    return 'autor nie dostał informacji – Facebook odmówił wysłania';
  }
}

// ---------- Skrzynka: wszystkie osoby, wyszukiwanie, pełna historia ----------
app.get('/api/mailbox', (req, res) => res.json(searchMailbox(String(req.query.q || '').slice(0, 100))));
app.get('/api/mailbox/:psid', (req, res) => res.json(personDetail(String(req.params.psid))));
app.post('/api/mailbox/:psid/facebook', async (req, res) => {
  try {
    const psid = String(req.params.psid);
    const person = await refreshPersonFromFacebook(psid, !!req.body?.force);
    // adTalk: true = na Facebooku trwa rozmowa o reklamie, null = nie udało się sprawdzić.
    res.json({ ...person, adTalk: await refreshAdTalk(psid) });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ---------- Praca: ogłoszenia z formularza na spottedkoszalin.pl ----------
cleanupJobs();
setInterval(cleanupJobs, 24 * 3600 * 1000).unref();
const siteErr = (res, err) => res.status(err.status || 502).json({ error: err.message });
app.get('/api/jobs', async (req, res) => {
  try { res.json(await listJobs(String(req.query.status || 'pending'))); } catch (err) { siteErr(res, err); }
});
// Oryginał i wersja poprawiona przez AI (tworzona raz)
app.post('/api/jobs/:id/versions', async (req, res) => {
  try { res.json(await jobVersions(req.params.id)); } catch (err) { siteErr(res, err); }
});
app.delete('/api/jobs/:id', async (req, res) => {
  try { const out = await deleteJob(req.params.id); forgetJob(req.params.id); res.json(out); } catch (err) { siteErr(res, err); }
});
app.post('/api/jobs/:id/:action', async (req, res) => {
  try {
    const out = await jobAction(req.params.id, req.params.action, req.body || {});
    // zatwierdzona poprawka łączy się z ogłoszeniem i jej osobny numer znika, więc kopia treści od AI też jest zbędna
    if (out.id && Number(out.id) !== Number(req.params.id)) forgetJob(req.params.id);
    res.json(out);
  } catch (err) { siteErr(res, err); }
});
app.patch('/api/jobs/:id', async (req, res) => {
  try { res.json(await updateJob(req.params.id, req.body || {})); } catch (err) { siteErr(res, err); }
});

app.get('/api/stats', (req, res) => res.json(getStats(Math.min(365, Math.max(1, Number(req.query.days) || 30)))));

app.get('/api/fb-check', async (_req, res) => {
  try { res.json(await diagnose()); } catch (err) { res.status(500).json({ error: err.message }); }
});

if (!IS_PROD) app.post('/api/demo-seed', (_req, res) => res.json({ ok: true, added: seedDemo() }));

// Lokalnie panel widać tylko na tym komputerze (HOST=0.0.0.0 otwiera go w sieci domowej).
const server = app.listen({ port: PORT, host: process.env.HOST || (IS_PROD ? undefined : '127.0.0.1') }, () => {
  console.log(`Panel Spotted Koszalin działa: http://localhost:${PORT}`);
  console.log(`Facebook: ${fbEnabled() ? 'podłączony' : 'NIE podłączony (tryb demo)'} | AI: ${aiEnabled() ? AI_MODEL : 'brak klucza (tryb demo)'}`);
  startWorkers();
  startSitePolling();
});

// Docker przy wgrywaniu nowej wersji wysyła SIGTERM. Bez tej obsługi panel byłby zabity w środku publikacji.
let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`[Zamykanie] ${signal}: kończę trwające zadania`);
  try { await stopWorkers(); } catch (err) { console.error('[Zamykanie]', err.message); }
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
