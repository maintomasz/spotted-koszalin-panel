// Drugi stopień logowania: passkey (Face ID / Touch ID) oraz kody z aplikacji (np. „Hasła” na iPhonie)
// razem z jednorazowymi kodami awaryjnymi. Stan trzymamy w DATA_DIR/security.json (prawa 0600).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { DATA_DIR } from './db.js';

const FILE = path.join(DATA_DIR, 'security.json');
const ISSUER = 'Spotted Koszalin';
const ACCOUNT = 'panel';

function emptyState() {
  return { totp: null, recovery: [], passkeys: [], userId: crypto.randomBytes(16).toString('base64url') };
}
let state = emptyState();
// Awaryjne wyłączenie passkeyów i kodów (gdy stracisz wszystkie urządzenia): ustaw SECURITY_RESET=1 w Coolify, wdróż,
// zaloguj się hasłem i usuń zmienną. Działa tylko raz – zapomniana zmienna nie wyłączy zabezpieczeń przy kolejnym wdrożeniu.
const RESET_MARK = path.join(DATA_DIR, '.security-reset-done');
const wantReset = process.env.SECURITY_RESET === '1';
if (!wantReset) fs.rmSync(RESET_MARK, { force: true });
for (const f of fs.readdirSync(DATA_DIR)) if (f.startsWith('security.json.reset-')) fs.rmSync(path.join(DATA_DIR, f), { force: true }); // stare sekrety
if (wantReset && !fs.existsSync(RESET_MARK)) {
  fs.rmSync(FILE, { force: true });
  fs.writeFileSync(RESET_MARK, new Date().toISOString(), { mode: 0o600 });
  console.warn('[Bezpieczeństwo] SECURITY_RESET=1 – passkeye i kody zostały wyłączone (jednorazowo). Usuń tę zmienną w Coolify!');
} else if (fs.existsSync(FILE)) {
  try { state = { ...emptyState(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) {
    console.error('[Bezpieczeństwo] nie można odczytać security.json – logowanie tylko hasłem jest ZABLOKOWANE', e);
    state = { ...emptyState(), broken: true };
  }
}
function save() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

export const totpEnabled = () => Boolean(state.totp?.enabled);
export const hasPasskeys = () => state.passkeys.length > 0;
// Gdy włączony jest którykolwiek drugi stopień, samo hasło nie wystarcza.
export const secondFactorRequired = () => totpEnabled() || hasPasskeys() || Boolean(state.broken);

export function summary() {
  return {
    totp: totpEnabled(),
    recoveryLeft: state.recovery.filter((r) => !r.used).length,
    passkeys: state.passkeys.map((p) => ({ id: p.id, name: p.name, created: p.created, lastUsed: p.lastUsed || null })),
  };
}

// ---------- Kody z aplikacji (TOTP, RFC 6238) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  let bits = 0; let value = 0; const out = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export function totpCode(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
const stepNow = () => Math.floor(Date.now() / 30_000);
const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Sprawdza kod (±30 s tolerancji zegara). Każdy kod działa tylko raz.
function checkTotp(secret, code, lastStep = 0) {
  const now = stepNow();
  for (const s of [now - 1, now, now + 1]) if (s > lastStep && eq(totpCode(secret, s), code)) return s;
  return 0;
}

let pendingTotp = null; // { secret, exp } – w trakcie konfiguracji, aż podasz pierwszy kod
export async function startTotpSetup() {
  const secret = base32(crypto.randomBytes(20));
  pendingTotp = { secret, exp: Date.now() + 15 * 60_000 };
  const uri = `otpauth://totp/${encodeURIComponent(`${ISSUER}:${ACCOUNT}`)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=30`;
  const qr = await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: `data:image/svg+xml;base64,${Buffer.from(qr).toString('base64')}` };
}
const normCode = (c) => String(c || '').replace(/[\s-]/g, '').toLowerCase();
export function confirmTotpSetup(code) {
  if (!pendingTotp || pendingTotp.exp < Date.now()) throw new Error('Konfiguracja wygasła – zacznij od nowa.');
  const step = checkTotp(pendingTotp.secret, normCode(code));
  if (!step) throw new Error('Kod się nie zgadza. Sprawdź, czy zegar w telefonie jest ustawiony automatycznie.');
  state.totp = { secret: pendingTotp.secret, enabled: true, lastStep: step, created: Date.now() };
  pendingTotp = null;
  const codes = newRecoveryCodes();
  save();
  return codes;
}
export function disableTotp() {
  state.totp = null;
  state.recovery = [];
  save();
}

// ---------- Kody awaryjne ----------
// Nowe kody: scrypt z solą. Starsze zapisane jako sam SHA-256 dalej działają.
const slowHash = (s, salt) => crypto.scryptSync(s, salt, 32).toString('hex');
const oldHash = (s) => crypto.createHash('sha256').update(s).digest('hex');
function newRecoveryCodes() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const codes = Array.from({ length: 10 }, () => {
    const b = crypto.randomBytes(8);
    const s = [...b].map((x) => abc[x % abc.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
  const salt = crypto.randomBytes(16).toString('hex');
  state.recovery = codes.map((c) => ({ h: slowHash(normCode(c), salt), salt, used: false }));
  return codes;
}
export function regenerateRecoveryCodes() {
  const codes = newRecoveryCodes();
  save();
  return codes;
}

// Drugi krok po haśle: kod z aplikacji albo kod awaryjny. Zwraca 'totp' | 'recovery' | null.
export function verifySecondStep(input) {
  const c = normCode(input);
  if (totpEnabled() && /^\d{6}$/.test(c)) {
    const step = checkTotp(state.totp.secret, c, state.totp.lastStep || 0);
    if (step) { state.totp.lastStep = step; save(); return 'totp'; }
    return null;
  }
  if (/^[a-z0-9]{8}$/.test(c)) {
    const bySalt = new Map(); // wszystkie kody mają wspólną sól, więc liczymy skrót raz
    const h = (salt) => { if (!bySalt.has(salt)) bySalt.set(salt, salt ? slowHash(c, salt) : oldHash(c)); return bySalt.get(salt); };
    const r = state.recovery.find((x) => !x.used && eq(x.h, h(x.salt || '')));
    if (r) { r.used = true; r.usedAt = Date.now(); save(); return 'recovery'; }
  }
  return null;
}

// ---------- Passkey (WebAuthn) ----------
const challenges = new Map(); // id -> { challenge, kind, exp }
setInterval(() => { const n = Date.now(); for (const [k, v] of challenges) if (v.exp < n) challenges.delete(k); }, 60_000).unref();
function keepChallenge(challenge, kind) {
  while (challenges.size >= 500) challenges.delete(challenges.keys().next().value); // zalew żądań: wypadają najstarsze
  const id = crypto.randomBytes(18).toString('base64url');
  challenges.set(id, { challenge, kind, exp: Date.now() + 5 * 60_000 });
  return id;
}
function takeChallenge(id, kind) {
  const c = id && challenges.get(id);
  if (id) challenges.delete(id);
  if (!c || c.kind !== kind || c.exp < Date.now()) throw new Error('Czas na potwierdzenie minął – spróbuj jeszcze raz.');
  return c.challenge;
}

export async function passkeyRegisterOptions(rpID) {
  const options = await generateRegistrationOptions({
    rpName: ISSUER,
    rpID,
    userName: 'Spotted Koszalin – panel',
    userDisplayName: 'Spotted Koszalin – panel',
    userID: Buffer.from(state.userId, 'base64url'),
    attestationType: 'none',
    excludeCredentials: state.passkeys.map((p) => ({ id: p.id, transports: p.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { options, challengeId: keepChallenge(options.challenge, 'reg') };
}
export async function passkeyRegisterVerify({ response, challengeId, origin, rpID, name }) {
  const expectedChallenge = takeChallenge(challengeId, 'reg');
  const v = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  if (!v.verified) throw new Error('Nie udało się potwierdzić passkeya.');
  const { credential } = v.registrationInfo;
  if (state.passkeys.some((p) => p.id === credential.id)) throw new Error('Ten passkey jest już dodany.');
  state.passkeys.push({
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports || response.response?.transports || [],
    name: String(name || 'Passkey').slice(0, 60),
    created: Date.now(),
  });
  save();
}
export async function passkeyLoginOptions(rpID) {
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: [] });
  return { options, challengeId: keepChallenge(options.challenge, 'auth') };
}
export async function passkeyLoginVerify({ response, challengeId, origin, rpID }) {
  const expectedChallenge = takeChallenge(challengeId, 'auth');
  const pk = state.passkeys.find((p) => p.id === response?.id);
  if (!pk) throw new Error('Ten passkey nie jest przypisany do panelu.');
  const v = await verifyAuthenticationResponse({
    response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    // Kopia do osobnego Uint8Array – Buffer z puli Node'a ma przesunięcie, którego biblioteka nie uwzględnia.
    credential: { id: pk.id, publicKey: new Uint8Array(Buffer.from(pk.publicKey, 'base64url')), counter: pk.counter, transports: pk.transports },
  });
  if (!v.verified) throw new Error('Nie udało się potwierdzić passkeya.');
  pk.counter = v.authenticationInfo.newCounter;
  pk.lastUsed = Date.now();
  save();
  return pk.name;
}
export function removePasskey(id) {
  const before = state.passkeys.length;
  state.passkeys = state.passkeys.filter((p) => p.id !== id);
  if (state.passkeys.length === before) throw new Error('Nie ma takiego passkeya.');
  save();
}
