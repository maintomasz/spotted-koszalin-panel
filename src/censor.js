// Gwiazdkowanie słów, na które Facebook źle reaguje (lista w Ustawieniach, wpisuje się początki słów).
// „fajerwerki” → „faj*****ki”, „petardy” → „pet**dy”. Adresy stron zostają bez zmian.
const MAX_WORDS = 100;

export function censorStems(list) {
  return String(list || '').split(/[,\n;]+/).map((x) => x.trim()).filter((x) => x.replace(/\s/g, '').length >= 3).slice(0, MAX_WORDS);
}

const maskWord = (w) => {
  const c = [...w];
  const tail = c.length >= 7 ? 2 : 1;
  const stars = Math.max(1, c.length - 3 - tail);
  return c.length < 5 ? c[0] + '*'.repeat(c.length - 1) : c.slice(0, 3).join('') + '*'.repeat(stars) + c.slice(3 + stars).join('');
};

export function censorWords(text, list) {
  const stems = censorStems(list);
  if (!text || !stems.length) return text || '';
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<!\\p{L})(?:${stems.map((s) => s.split(/\s+/).map((w) => `${esc(w)}\\p{L}*`).join('\\s+')).join('|')})`, 'giu');
  return String(text).split(/(https?:\/\/\S+|www\.\S+)/i)
    .map((part, i) => (i % 2 ? part : part.replace(re, (m) => m.replace(/\p{L}+/gu, maskWord)))).join('');
}
