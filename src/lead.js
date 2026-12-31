// Przy wgrywaniu nowej wersji przez chwilę działają dwie kopie panelu na tej samej bazie.
// W tle (publikacje, AI, wiadomości) pracuje tylko ta, która ma „dyżur”, więc nic nie wyjdzie podwójnie.
import crypto from 'node:crypto';
import { db } from './db.js';

db.exec('CREATE TABLE IF NOT EXISTS worker_lease (id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT NOT NULL, until INTEGER NOT NULL)');
const ME = crypto.randomUUID();
export const LEASE_MS = Number(process.env.LEASE_MS) || 45_000;
let until = 0;
let stopping = false;

export const isLeader = () => !stopping && Date.now() < until;
export const isStopping = () => stopping;

// Bierze albo przedłuża dyżur. Zwraca true tylko w chwili przejęcia.
export function takeLead() {
  if (stopping && !until) return false;
  const now = Date.now();
  const next = now + LEASE_MS;
  const had = now < until;
  const { changes } = db.prepare(`INSERT INTO worker_lease (id, owner, until) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, until = excluded.until
    WHERE worker_lease.owner = excluded.owner OR worker_lease.until < ?`).run(ME, next, now);
  until = Number(changes) ? next : 0;
  return until > 0 && !had;
}

export const stopLeading = () => { stopping = true; };   // nic nowego nie zaczynamy, ale dyżur trzymamy do końca pracy
export function releaseLead() {
  db.prepare('DELETE FROM worker_lease WHERE id = 1 AND owner = ?').run(ME);
  until = 0;
}
