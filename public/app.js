// Panel moderacji – logika w przeglądarce.
const $ = (sel, el = document) => el.querySelector(sel);
const main = $('#main');
let tab = 'new';
let status = {};
let settingsCache = null;
const cards = new Map(); // id -> { el, sig, dirty }

const VERDICT = {
  publish: '✅ Do publikacji', needs_edit: '✏️ Wymaga poprawek', commercial: '💰 Komercyjne',
  reject: '⛔ Odrzucić', manual_check: '👀 Sprawdź ręcznie', conversation: '💬 Rozmowa',
};
// Zakładka „Posty” ma dwa osobne widoki: to, co idzie na stronę (kolejka + opublikowane), i to, co odpadło (odrzucone + automat).
const CLOSED_TABS = [['closed', 'Wszystkie odrzucone'], ['rejected_auto', '🤖 Odrzucił automat'], ['auto_posts', '🤖 Puścił automat']];
const isClosedTab = () => CLOSED_TABS.some(([k]) => k === tab);
const isInboxTab = () => tab === 'new' || tab === 'conversations';

// ---------- Szybkie odpowiedzi (szablony z wyzwalaczami) ----------
const presetList = () => settingsCache?.presets_list || [];
const presetById = (id) => presetList().find((p) => p.id === id);
const PRESET_ACTION_BTN = { reject: '⛔ Wyślij i odrzuć', commercial: '💰 Wyślij i oznacz jako reklama', conversation: '💬 Wyślij i przenieś do rozmów' };
const PRESET_ACTION_DONE = { reject: 'odrzucono', commercial: 'oznaczono jako reklama', conversation: 'przeniesiono do rozmów' };
const PRESET_ACTION_LABEL = { reject: 'Odrzuć', commercial: 'Oznacz jako reklama', conversation: 'Przenieś do rozmów' };
// Szablony o pracy tylko proszą o uzupełnienie – to nie jest odmowa.
const isJobPreset = (p) => p.id === 'praca' || p.id === 'szukam_pracy';
function quickReplies(suggested, act) {
  const list = presetList();
  if (!list.length) return '';
  const ordered = [...list].sort((a, b) => (b.id === suggested) - (a.id === suggested));
  const sugg = presetById(suggested);
  return `<div class="qr">
    ${sugg ? `<div class="qr-sugg">⭐ AI proponuje odpowiedź: <b>${esc(sugg.name)}</b></div>` : ''}
    <div class="qr-row">${ordered.map((p) => `<button class="chip-btn${p.id === suggested ? ' sugg' : ''}" data-act="${act}" data-preset="${esc(p.id)}">${p.id === suggested ? '⭐ ' : ''}${esc(p.name)}</button>`).join('')}</div>
  </div>`;
}
const inboxUrl = () => `https://business.facebook.com/latest/inbox/all/${status.pageId ? `?asset_id=${encodeURIComponent(status.pageId)}` : ''}`;
const CATEGORY = {
  pytanie_polecenie: 'pytanie / polecenie', pomoc_dorazna: '🆘 pilna pomoc', szukanie_towarzystwa: 'szukanie towarzystwa', oferta_pracy: '💼 daje pracę', szukam_pracy: '💼 szuka pracy', zgubione_znalezione: 'zgubione / znalezione', zwierzeta: 'zwierzęta', leki: '💊 leki',
  ostrzezenie: 'ostrzeżenie', spotted: 'spotted', podziekowanie: 'podziękowanie', skarga_problem: 'skarga / problem',
  wydarzenie: 'wydarzenie', komercyjne: 'komercyjne', inne: 'inne',
};
const ISSUE = {
  dane_osobowe: 'Dane osobowe', wizerunek_twarz: 'Wizerunek / twarz', tablica_rejestracyjna: 'Tablica rejestracyjna',
  dokument_tozsamosci: 'Dokument tożsamości', pomowienie_znieslawienie: 'Pomówienie', zniewaga_wulgaryzmy: 'Zniewaga / wulgaryzmy',
  mowa_nienawisci: 'Mowa nienawiści', przemoc_grozby: 'Przemoc / groźby', tresci_seksualne: 'Treści seksualne',
  nielegalne: 'Nielegalne', reklama_komercja: 'Reklama', spam_oszustwo: 'Spam / oszustwo', dezinformacja: 'Dezinformacja', inne: 'Inne',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ts) => ts ? new Date(ts).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('pl-PL', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit' });

function toast(msg, opts = {}) {
  const t = $("#toast");
  t.innerHTML = "";
  const span = document.createElement("span");
  span.textContent = msg;
  t.appendChild(span);
  if (opts.undoId) {
    const b = document.createElement("button");
    b.textContent = "Cofnij";
    b.onclick = async () => {
      t.classList.remove("show");
      try { await api(`/api/submissions/${opts.undoId}/restore`, { body: {} }); toast("↩︎ Cofnięto"); tick(); } catch (err) { toast(err.message); }
    };
    t.appendChild(b);
  }
  t.classList.toggle("has-action", !!opts.undoId);
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), opts.undoId ? 6000 : 3000);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401) { location.href = '/login'; throw new Error('Wylogowano'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Błąd ${res.status}`);
  return data;
}

// ---------- Status i liczniki ----------
async function refreshStatus() {
  status = await api('/api/status');
  for (const el of document.querySelectorAll('[data-count]')) {
    const n = status.counts[el.dataset.count];
    el.textContent = n ? n : '';
  }
  $('[data-tab="posts"]').classList.toggle('has-error', !!status.counts.failed);
  const parts = [
    status.fb ? 'Facebook: połączony' : 'Facebook: tryb demo',
    status.ai ? `AI: ${status.model}` : 'AI: tryb demo (brak klucza)',
  ];
  $('#modeInfo').textContent = parts.join(' · ');
}

// ---------- Zakładki ----------
document.getElementById('tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  tab = b.dataset.tab;
  if (tab === "mailbox") mailboxPerson = null;
  for (const x of document.querySelectorAll('#tabs button')) x.classList.toggle('active', x === b);
  cards.clear();
  threadCards.clear();
  main.innerHTML = '';
  render();
});

// Przełącznik dwóch widoków w „Postach”; w drugim dodatkowo filtry.
function postTabsBar() {
  const chip = (k, l, active) => `<button class="chip-btn${active ? ' on' : ''}" data-pt="${k}">${l}</button>`;
  const closed = isClosedTab();
  return `<div class="post-views">${chip('posts', '🕒 Kolejka i opublikowane', !closed)}${chip('closed', '⛔ Odrzucone i automat', closed)}</div>${
    closed ? `<div class="job-subtabs">${CLOSED_TABS.map(([k, l]) => chip(k, l, k === tab)).join('')}</div>` : ''}`;
}
main.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pt]');
  if (!b) return;
  tab = b.dataset.pt;
  render();
});

async function render() {
  try {
    if (tab === 'settings') return renderSettings();
    if (tab === 'conversations') return renderThreads(await api('/api/threads'));
    if (tab === 'mailbox') return mailboxPerson ? renderPerson(mailboxPerson) : renderMailbox();
    if (tab === 'jobs') return renderJobs();
    const asked = tab;
    if (tab === 'posts' || isClosedTab()) {
      const [st, ...lists] = await Promise.all([settingsCache || api('/api/settings'),
        ...(tab === 'posts' ? ['failed', 'queued', 'published'] : [tab]).map((l) => api(`/api/submissions?status=${l}`))]);
      settingsCache = st;
      if (tab === asked) renderPosts(lists);
      return;
    }
    const items = await api(`/api/submissions?status=${tab}`);
    if (tab !== asked) return; // w międzyczasie przełączono listę
    return renderInbox(items);
  } catch (err) {
    main.innerHTML = `<div class="empty error-text">${esc(err.message)}</div>`;
  }
}

// ---------- Do decyzji ----------
function renderInbox(items) {
  const ids = new Set(items.map((i) => i.id));
  for (const [id, c] of cards) if (!ids.has(id)) { c.el.remove(); cards.delete(id); }
  if (!items.length) {
    main.innerHTML = tab === 'conversations'
      ? `<div class="empty">Brak rozmów do obsłużenia 💬<br><small>Tu trafiają wiadomości, które nie są postami – pytania do admina, powitania, dalszy ciąg rozmowy.</small></div>`
      : `<div class="empty">Brak nowych wiadomości 🎉<br><small>Nowe pojawią się tu automatycznie.</small></div>`;
    cards.clear();
    return;
  }
  $('.empty', main)?.remove();
  let prev = null;
  for (const s of items) {
    const sig = `${s.ai_status}|${s.updated_at}|${s.sender_name || ''}`;
    let c = cards.get(s.id);
    if (!c) {
      c = { el: document.createElement('div'), sig: null, dirty: false };
      c.el.className = 'card';
      cards.set(s.id, c);
    }
    if (c.sig !== sig) {
      if (!c.dirty) { fillCard(c, s); c.sig = sig; }
      else if (!$('.stale', c.el)) {
        const n = document.createElement('div');
        n.className = 'notice info stale';
        n.innerHTML = 'Zgłoszenie się zmieniło (nowa ocena AI lub dopisana wiadomość). <a href="#">Odśwież kartę</a>';
        n.querySelector('a').onclick = (e) => { e.preventDefault(); c.dirty = false; fillCard(c, s); c.sig = sig; };
        c.el.prepend(n);
      }
    }
    // Przenosimy kartę tylko, gdy stoi w złym miejscu – przeniesienie zabiera kursor z pola tekstowego.
    if (prev ? prev.nextElementSibling !== c.el : main.firstElementChild !== c.el) { if (prev) prev.after(c.el); else main.prepend(c.el); }
    prev = c.el;
  }
}

function windowLeft(s) {
  if (s.source !== 'facebook') return '';
  const left = s.last_user_message_at + 24 * 3600 * 1000 - Date.now();
  if (left <= 0) return '<span class="timer late" title="Minęło 24 h – nie da się już odpisać na Messengerze">⏱ po 24h</span>';
  const h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
  return `<span class="timer${h < 3 ? ' late' : ''}" title="Pozostały czas na odpowiedź na Messengerze">⏱ ${h}h${h < 3 ? ` ${m}m` : ''}</span>`;
}

// Wideo: najpierw kopia na serwerze, a dla starszych zgłoszeń link z Messengera (może już wygasnąć).
const videoSrc = (a) => (a.file ? `/media/${a.file}` : a.url || '');
function videoBlock(s) {
  const vids = (s.attachments || []).map((a, i) => ({ a, i })).filter((x) => x.a.type === 'video' && (x.a.file || x.a.url));
  if (!vids.length) return s.has_video ? '<div class="notice">🎬 Wideo nie dotarło do panelu – obejrzyj je w skrzynce FB.</div>' : '';
  const hasImgs = (s.attachments || []).some((a) => a.type === 'image' && a.file);
  return vids.map(({ a, i }, n) => `<div class="video-box">
      <video controls playsinline preload="metadata" src="${esc(videoSrc(a))}"></video>
      <label class="vid-pick"><input type="checkbox" class="vid-on" value="${i}" ${n === 0 ? 'checked' : ''}> 🎬 Opublikuj z tym wideo</label>
      ${a.file ? '' : '<div class="img-hint">Wideo z linku Facebooka – jeśli się nie odtwarza, link wygasł.</div>'}
    </div>`).join('') + (hasImgs ? '<div class="img-hint">Facebook nie łączy wideo ze zdjęciami – z zaznaczonym wideo opublikuje się samo wideo z tekstem.</div>' : '');
}

const fmtShort = (ts) => {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? fmtTime(ts) : fmt(ts);
};

// Suwak na karcie: cztery wersje tej samej treści.
const VERSIONS = ['Oryginał', 'Poprawiona', 'Ugrzeczniona', 'Maksymalnie grzeczna'];

function fillCard(c, s) {
  const el = c.el;
  const ai = s.ai_result;
  const images = (s.attachments || []).filter((a) => a.type === 'image' && a.file);
  const otherAtt = (s.attachments || []).filter((a) => a.type !== 'image' && a.type !== 'video');
  const aiPending = s.ai_status === 'pending' || s.ai_status === 'running';
  const skipped = s.ai_status === 'skipped';
  const afterAd = skipped && String(s.flags || '').split(',').includes('po_reklamie');
  const verdict = aiPending ? 'pending' : s.ai_status === 'error' ? 'error' : skipped ? 'manual_check' : ai?.verdict || 'manual_check';
  const verdictLabel = aiPending ? '<span class="spinner"></span> AI ocenia…' : s.ai_status === 'error' ? '⚠️ Błąd AI'
    : afterAd ? '💰 Ważne: pisze po reklamie'
    : skipped ? `${s.has_video ? '🎬' : (s.attachments || []).length ? '📷' : '📝'} Bez oceny AI – sprawdź sam` : VERDICT[verdict];
  const suggested = ai && ai.suggested_text ? ai.suggested_text : s.original_text;
  const hasText = !!(s.original_text || '').trim();
  const startStep = ai?.suggested_text ? 2 : 1;
  const notes = new Map((ai?.image_notes || []).map((n) => [n.image_number, n]));
  const hideNotes = [...notes.values()].filter((n) => n.needs_anonymization && n.what_to_hide);
  const issues = !aiPending && ai?.issues ? ai.issues : [];
  const who = s.sender_name || (s.source === 'facebook' ? 'Użytkownik FB' : s.source);

  el.innerHTML = `
    <div class="top">
      <span class="badge v-${afterAd ? 'commercial' : verdict}">${verdictLabel}</span>
      <span class="meta-r">${esc(who)} · ${fmtShort(s.created_at)} ${windowLeft(s)}</span>
    </div>
    ${ai?.summary && !aiPending ? `<div class="summary">${ai.category ? `<span class="cat">${esc(CATEGORY[ai.category] || ai.category)}</span> ` : ''}${esc(ai.summary.replace(/^\[DEMO – bez AI\]\s*/, ''))}</div>` : ''}
    ${ai?.auto_note && !aiPending ? `<div class="stat auto-note">${esc(ai.auto_note)}</div>` : ''}
    ${s.ai_status === 'error' ? `<div class="error-text">${esc(s.ai_error)}</div>` : ''}
    ${issues.length ? `<div class="chips">${issues.map((i) =>
      `<span class="chip sev-${esc(i.severity)}" title="${esc(i.description)}">${esc(ISSUE[i.type] || i.type)}</span>`).join('')}</div>` : ''}
    ${afterAd ? '<div class="notice ad-notice">Z tą osobą trwa rozmowa o reklamie. AI nie oceniało tej wiadomości i automat nic nie wysłał – odpisz sam.</div>' : ''}
    ${String(s.flags || '').includes('author_edit') ? '<div class="notice">⚠️ Autor dopisał coś, gdy post czekał w kolejce – publikacja wstrzymana. Sprawdź tekst i zatwierdź ponownie.</div>' : ''}
    ${String(s.flags || '').split(',').includes('po_automacie') ? '<div class="notice">⚠️ Autor dosłał coś, gdy automat zdążył już odpisać na samą treść (szablon do grupy, o lekach albo o pracy). Tu masz całość. Jeśli ma tak zostać, kliknij „Zamknij” – nie dostanie drugiej wiadomości.</div>' : ''}
    ${videoBlock(s)}
    ${otherAtt.length ? `<div class="notice info">Inne załączniki (${otherAtt.map((a) => esc(a.type)).join(', ')}) – sprawdź w skrzynce FB.</div>` : ''}
    ${images.length ? `<div class="thumbs-row">${images.map((img, i) => {
      const n = notes.get(i + 1);
      const on = !n || n.ok_to_publish !== false;
      return `<div class="thumb${on ? '' : ' off'}${img.redacted ? ' redacted' : ''}" data-img="${esc(img.file)}" data-idx="${i}" data-on="${on ? 1 : 0}" title="Dotknij, aby zakryć dane">
        <img src="/media/${esc(img.file)}" alt="zdjęcie ${i + 1}" loading="lazy">
        <button class="tick" aria-label="W poście / bez">${on ? '✓' : '✕'}</button><span class="num">${i + 1}</span>
        ${img.redacted ? '<span class="shield" title="Zakryte">🛡️</span>' : n?.needs_anonymization ? '<span class="warn">⚠️</span>' : ''}
      </div>`;
    }).join('')}</div>
    <div class="img-hint">Dotknij zdjęcia, żeby zakryć dane · ✓ w rogu = zdjęcie w poście</div>
    ${hideNotes.length ? `<div class="img-notes">⚠️ Zakryj: ${groupNotes(hideNotes)}</div>` : ''}` : ''}
    <div class="post" data-act="edit" title="Dotknij, aby edytować">${suggested ? esc(suggested) : '<i>(bez tekstu)</i>'}</div>
    <textarea class="post-edit" hidden>${esc(suggested)}</textarea>
    ${hasText && !aiPending ? `<div class="ver">
      <input type="range" class="ver-range" min="1" max="4" step="1" value="${startStep}" aria-label="Wersja treści" aria-valuetext="${VERSIONS[startStep - 1]}">
      <div class="ver-names">${VERSIONS.map((n, i) => `<button type="button" data-act="ver" data-step="${i + 1}" class="${i + 1 === startStep ? 'on' : ''}">${n}</button>`).join('')}</div>
      <div class="ver-note" hidden></div>
    </div>` : ''}
    ${`
    ${quickReplies(ai?.suggested_preset, 'preset')}
    <div class="actions6">
      <button class="btn primary" data-act="approve" title="Do kolejki publikacji"><span class="i">✅</span><span>Zatwierdź</span></button>
      <button class="btn danger" data-act="reject-quick" title="Odrzuć i wyślij wiadomość z szablonu"><span class="i">⛔</span><span>Odrzuć</span></button>
      <button class="btn money" data-act="commercial" title="Komercyjne – wyślij ofertę reklamy"><span class="i">💰</span><span>Reklama</span></button>
      <button class="btn" data-act="handled" title="Zamknij – zdejmij kartę bez wysyłania wiadomości"><span class="i">✖️</span><span>Zamknij</span></button>
      <button class="btn" data-act="approve-now" title="Opublikuj teraz, z pominięciem kolejki"><span class="i">🚀</span><span>Opublikuj od razu</span></button>
      <button class="btn" data-act="to-thread" title="To pytanie do admina – przenieś do Rozmów"><span class="i">💬</span><span>Rozmowa</span></button>
    </div>`}
    <div class="sub-slot"></div>`;

  const ta = $('.post-edit', el);
  const view = $('.post', el);
  const autosize = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
  const startEdit = () => {
    view.hidden = true; ta.hidden = false; autosize(); ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  };
  ta.addEventListener('input', () => { c.dirty = true; autosize(); });
  // Suwak wersji. Ręczne poprawki zostają przy swojej wersji, więc można wracać bez ich utraty.
  let step = startStep;     // wersja wybrana na suwaku
  let shown = startStep;    // wersja, której treść jest teraz w polu
  let verBusy = false;
  const drafts = { 1: s.original_text, 2: ai?.suggested_text || null, 3: null, 4: null };
  let verInfo = null;
  const takeVersions = (v) => {
    verInfo = v;
    drafts[2] ??= v.corrected;
    drafts[3] ??= v.polite;
    drafts[4] ??= v.safest;
  };
  if (s.versions && s.versions.source === (s.original_text || '').trim()) takeVersions(s.versions);
  const range = $('.ver-range', el);
  const markStep = () => {
    range.value = step;
    range.setAttribute('aria-valuetext', VERSIONS[step - 1]);
    el.querySelectorAll('.ver-names button').forEach((b) => b.classList.toggle('on', Number(b.dataset.step) === step));
  };
  const showStep = () => {
    shown = step;
    ta.value = drafts[step];
    view.textContent = drafts[step];
    if (!ta.hidden) autosize();
    const note = $('.ver-note', el);
    note.hidden = !(verInfo && step >= 3);
    if (step === 1 && ['oferta_pracy', 'szukam_pracy'].includes(ai?.category)) { // ogłoszenia o pracę mają być neutralne płciowo
      note.hidden = false;
      note.className = 'ver-note risk-mid';
      note.textContent = '⚠️ Ogłoszenie o pracę: oryginał może wskazywać płeć, a Kodeks pracy tego zabrania. Opublikuj jedną z poprawionych wersji.';
    }
    if (!note.hidden) {
      const high = verInfo.risk === 'wysokie';
      note.className = `ver-note risk-${high ? 'high' : verInfo.risk === 'srednie' ? 'mid' : 'low'}`;
      note.textContent = `${high ? '⛔ Lepiej nie publikować. ' : verInfo.risk === 'srednie' ? '⚠️ Zostało trochę ryzyka. ' : '✅ Ryzyko niskie. '}${verInfo.note || ''}`;
    }
  };
  const setStep = async (n) => {
    if (n === step) return;
    drafts[shown] = ta.value;
    step = n;
    c.dirty = true;
    markStep();
    if (drafts[step] != null) return showStep();
    if (verBusy) return;
    verBusy = true;
    const note = $('.ver-note', el);
    note.hidden = false;
    note.className = 'ver-note';
    note.innerHTML = '<span class="spinner"></span> AI przygotowuje wersje…';
    try {
      takeVersions(await api(`/api/submissions/${s.id}/versions`, { body: {} }));
    } catch (err) {
      step = shown;
      toast('⚠️ ' + err.message);
    }
    verBusy = false;
    markStep();
    showStep();
  };
  if (range && step === 1) showStep();
  range?.addEventListener('change', () => setStep(Number(range.value)));
  el.querySelectorAll('.thumb').forEach((t) => t.addEventListener('click', (e) => {
    if (e.target.closest('.tick')) {
      const on = t.dataset.on !== '1';
      t.dataset.on = on ? '1' : '0';
      t.classList.toggle('off', !on);
      $('.tick', t).textContent = on ? '✓' : '✕';
      c.dirty = true;
      return;
    }
    const att = images[Number(t.dataset.idx)];
    const note = notes.get(Number(t.dataset.idx) + 1);
    openRedactor(s, att, note, (newFile, redacted) => {
      // Podmieniamy miniaturę bez przeładowania karty (żeby nie zgubić edycji tekstu).
      att.file = newFile;
      att.redacted = redacted;
      t.dataset.img = newFile;
      $('img', t).src = `/media/${newFile}`;
      t.classList.toggle('redacted', redacted);
      $('.warn', t)?.remove();
      $('.shield', t)?.remove();
      if (redacted) t.insertAdjacentHTML('beforeend', '<span class="shield" title="Zakryte">🛡️</span>');
      c.dirty = true;
    });
  }));
  const selectedImages = () => [...el.querySelectorAll('.thumb[data-on="1"]')].map((x) => x.dataset.img);
  const selectedVideo = () => { const v = el.querySelector('.vid-on:checked'); return v ? Number(v.value) : undefined; };
  el.querySelectorAll('.vid-on').forEach((cb) => cb.addEventListener('change', () => {
    if (cb.checked) el.querySelectorAll('.vid-on').forEach((o) => { if (o !== cb) o.checked = false; });
  }));
  const slot = $('.sub-slot', el);

  const decide = async (btn, path, body, msg) => act1(btn, async () => {
    const r = await api(`/api/submissions/${s.id}/${path}`, { body });
    removeCard(s.id);
    toast(typeof msg === 'function' ? msg(r) : msg, { undoId: s.id });
  });

  el.onclick = async (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'edit') return startEdit();
    if (act === 'zoom') return lightbox(a.dataset.src);
    if (act === 'ver') return setStep(Number(a.dataset.step));
    if (verBusy && step !== shown && act.startsWith('approve')) return toast('⏳ Poczekaj, AI kończy wybraną wersję');
    if (act === 'approve') {
      return decide(a, 'approve', { text: ta.value, images: selectedImages(), video: selectedVideo() }, (r) => `✅ Zaplanowano na ${fmtTime(r.scheduled_at)}`);
    }
    if (act === 'approve-now') {
      return decide(a, 'approve', { text: ta.value, images: selectedImages(), video: selectedVideo(), now: true }, '🚀 Publikuję w ciągu kilkunastu sekund');
    }
    const canReply = s.source === 'facebook';
    const openPreset = (p) => {
      slot.innerHTML = `<div class="sub-panel">
        <div class="label"><span>📋 <b>${esc(p.name)}</b> – możesz poprawić treść przed wysłaniem</span></div>
        <label class="row small"><input type="checkbox" class="send" ${canReply ? 'checked' : 'disabled'}>
          Wyślij na Messengerze${canReply ? '' : ' (to nie jest wiadomość z FB)'}</label>
        <textarea class="msg">${esc(p.text)}</textarea>
        <div class="row">
          <button class="btn ${isJobPreset(p) ? 'primary' : p.action === 'commercial' ? 'money' : p.action === 'reject' ? 'danger' : 'primary'} grow" data-act="preset-go" data-preset="${esc(p.id)}">${isJobPreset(p) ? '💼 Wyślij prośbę o uzupełnienie' : PRESET_ACTION_BTN[p.action] || 'Wyślij'}</button>
          <button class="btn" data-act="cancel">Anuluj</button>
        </div></div>`;
      const m = $('.msg', slot);
      m.style.height = Math.min(320, m.scrollHeight + 2) + 'px';
      slot.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    if (act === 'preset') {
      const p = presetById(a.dataset.preset);
      if (p) openPreset(p);
      return;
    }
    if (act === 'preset-go') {
      const p = presetById(a.dataset.preset);
      const send = $('.send', slot).checked;
      return decide(a, 'preset', { presetId: p.id, text: $('.msg', slot).value, send },
        (r) => `📋 ${p.name}: ${isJobPreset(p) ? 'czekamy na uzupełnione ogłoszenie' : PRESET_ACTION_DONE[r.action] || 'gotowe'}${r.reply === 'wysłano' ? ' · wysłano wiadomość' : ''}`);
    }
    if (act === 'reject-quick') {
      const st = settingsCache || (settingsCache = await api('/api/settings'));
      return decide(a, 'reject', { message: presetById('odrzucenie')?.text || st.template_reject }, (r) => `⛔ Odrzucono${r.reply === 'wysłano' ? ' · wysłano wiadomość' : ''}`);
    }
    if (act === 'commercial' && presetById('reklama')) return openPreset(presetById('reklama'));
    if (act === 'commercial' || act === 'reject') {
      const st = settingsCache || (settingsCache = await api('/api/settings'));
      const isCom = act === 'commercial';
      const msg = isCom ? st.template_commercial : `${presetById('odrzucenie')?.text || st.template_reject}\n\nPowód: `;
      slot.innerHTML = `<div class="sub-panel">
        <label class="row small"><input type="checkbox" class="send" ${canReply ? 'checked' : 'disabled'}>
          ${isCom ? 'Wyślij ofertę reklamy na Messengerze' : 'Wyślij wiadomość z powodem'}${canReply ? '' : ' (to nie jest wiadomość z FB)'}</label>
        <textarea class="msg">${esc(msg)}</textarea>
        <div class="row">
          <button class="btn ${isCom ? 'money' : 'danger'} grow" data-act="${isCom ? 'commercial-go' : 'reject-go'}">${isCom ? '💰 Oznacz jako komercyjne' : '⛔ Odrzuć'}</button>
          <button class="btn" data-act="cancel">Anuluj</button>
        </div></div>`;
      const m = $('.msg', slot);
      m.focus();
      m.setSelectionRange(m.value.length, m.value.length);
      return;
    }
    if (act === 'commercial-go' || act === 'reject-go') {
      const message = $('.send', slot).checked ? $('.msg', slot).value : '';
      const isCom = act === 'commercial-go';
      return decide(a, isCom ? 'commercial' : 'reject', { message },
        (r) => `${isCom ? '💰 Komercyjne' : '⛔ Odrzucono'}${r.reply === 'wysłano' ? ' · wysłano wiadomość' : ''}`);
    }
    if (act === 'cancel') { slot.innerHTML = ''; return; }
    if (act === 'more') {
      if (slot.innerHTML) { slot.innerHTML = ''; return; }
      slot.innerHTML = `<div class="sub-panel menu">
        <button class="btn" data-act="approve">✅ To jednak post – zatwierdź do kolejki</button>
        <button class="btn" data-act="reject">✍️ Odrzuć z powodem</button></div>`;
      return;
    }
    if (act === 'handled') return decide(a, 'handled', {}, '✖️ Zamknięto');
    if (act === 'to-thread') return decide(a, 'to-thread', {}, '💬 Przeniesiono do „Rozmów”');
  };
}

// Te same uwagi dla kilku zdjęć pokazujemy raz: „1, 2, 3: tablica rejestracyjna”.
function groupNotes(list) {
  const by = new Map();
  for (const n of list) {
    const k = n.what_to_hide.replace(/\s*\(demo nie widzi zdjęć\)\.?/, '').trim();
    by.set(k, [...(by.get(k) || []), n.image_number]);
  }
  return [...by].map(([txt, nums]) => `<b>${nums.join(', ')}</b> ${esc(txt)}`).join(' · ');
}

// ---------- Edytor zakrywania danych na zdjęciu ----------
function openRedactor(sub, att, note, onSaved) {
  // Zawsze pracujemy na ORYGINALE – zapisane prostokąty da się potem poprawić.
  const baseFile = att.orig || att.file;
  let boxes = (att.boxes || []).map((b) => ({ ...b }));
  let selected = -1;
  let defaultStyle = 'black';
  const history = [];
  const pushHistory = () => { history.push(JSON.stringify(boxes)); if (history.length > 50) history.shift(); };

  const ov = document.createElement('div');
  ov.className = 'redactor';
  ov.innerHTML = `
    <div class="r-status"></div>
    <div class="r-stage"><div class="r-wrap"><img class="r-img" alt=""><div class="r-layer"></div></div></div>
    <div class="r-tools">
      <button class="btn" data-r="style">⬛ Czarny</button>
      <button class="btn" data-r="del">🗑 Usuń</button>
      <button class="btn" data-r="undo">↩︎ Cofnij</button>
      <button class="btn" data-r="clear">Wyczyść</button>
    </div>
    <div class="r-foot">
      ${att.orig ? '<button class="btn" data-r="revert">Przywróć oryginał</button>' : ''}
      <button class="btn" data-r="cancel">Anuluj</button>
      <button class="btn primary grow" data-r="save">💾 Zapisz zakrycie</button>
    </div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = 'hidden';
  const img = $('.r-img', ov);
  const wrap = $('.r-wrap', ov);
  const layer = $('.r-layer', ov);
  const status = $('.r-status', ov);
  const styleBtn = $('[data-r="style"]', ov);
  const close = () => { ov.remove(); document.body.style.overflow = ''; };
  const setStatus = (t, cls = '') => { status.className = 'r-status ' + cls; status.innerHTML = t; };

  // Dopasowanie obrazka do ekranu (proporcje zachowane, prostokąty w ułamkach 0–1).
  const fit = () => {
    if (!img.naturalWidth) return;
    const st = $('.r-stage', ov).getBoundingClientRect();
    const scale = Math.min(st.width / img.naturalWidth, st.height / img.naturalHeight);
    wrap.style.width = img.naturalWidth * scale + 'px';
    wrap.style.height = img.naturalHeight * scale + 'px';
  };
  img.onload = () => { fit(); draw(); };
  img.src = `/media/${baseFile}`;
  window.addEventListener('resize', fit);

  const draw = () => {
    layer.innerHTML = boxes.map((b, i) => `<div class="r-box ${b.style}${i === selected ? ' sel' : ''}" data-i="${i}"
      style="left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%">
      ${b.label ? `<span class="r-label">${esc(b.label)}</span>` : ''}${i === selected ? '<span class="r-handle"></span>' : ''}</div>`).join('');
    const st = selected >= 0 ? boxes[selected].style : defaultStyle;
    styleBtn.textContent = st === 'black' ? '⬛ Czarny' : '🌫 Rozmycie';
    $('[data-r="del"]', ov).disabled = selected < 0;
    $('[data-r="undo"]', ov).disabled = !history.length;
  };

  setStatus(boxes.length ? 'Zapisane zakrycie – możesz je poprawić.' : 'Przeciągnij palcem po zdjęciu, żeby zakryć fragment.');

  // --- Rysowanie / przesuwanie / zmiana rozmiaru palcem ---
  let drag = null;
  const pos = (e) => {
    const r = wrap.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  wrap.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    wrap.setPointerCapture(e.pointerId);
    const p = pos(e);
    const boxEl = e.target.closest('.r-box');
    pushHistory();
    if (e.target.classList.contains('r-handle')) {
      drag = { mode: 'resize', i: selected, start: p, orig: { ...boxes[selected] } };
    } else if (boxEl) {
      selected = Number(boxEl.dataset.i);
      drag = { mode: 'move', i: selected, start: p, orig: { ...boxes[selected] } };
      draw();
    } else {
      boxes.push({ x: p.x, y: p.y, w: 0, h: 0, style: defaultStyle, label: '' });
      selected = boxes.length - 1;
      drag = { mode: 'new', i: selected, start: p };
      draw();
    }
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = pos(e);
    const b = boxes[drag.i];
    if (drag.mode === 'new') {
      b.x = Math.min(p.x, drag.start.x); b.y = Math.min(p.y, drag.start.y);
      b.w = Math.abs(p.x - drag.start.x); b.h = Math.abs(p.y - drag.start.y);
    } else if (drag.mode === 'move') {
      b.x = Math.min(1 - b.w, Math.max(0, drag.orig.x + p.x - drag.start.x));
      b.y = Math.min(1 - b.h, Math.max(0, drag.orig.y + p.y - drag.start.y));
    } else {
      b.w = Math.max(0.01, Math.min(1 - b.x, drag.orig.w + p.x - drag.start.x));
      b.h = Math.max(0.01, Math.min(1 - b.y, drag.orig.h + p.y - drag.start.y));
    }
    draw();
  });
  const endDrag = () => {
    if (!drag) return;
    const b = boxes[drag.i];
    if (drag.mode === 'new' && (b.w < 0.015 || b.h < 0.015)) { boxes.splice(drag.i, 1); selected = -1; history.pop(); }
    else if (drag.mode !== 'new' && JSON.stringify(b) === JSON.stringify(drag.orig)) history.pop(); // samo zaznaczenie
    drag = null;
    draw();
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);


  ov.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-r]');
    if (!a) return;
    const act = a.dataset.r;
    if (act === 'cancel') return close();
    if (act === 'style') {
      if (selected >= 0) { pushHistory(); boxes[selected].style = boxes[selected].style === 'black' ? 'pixelate' : 'black'; }
      else defaultStyle = defaultStyle === 'black' ? 'pixelate' : 'black';
      return draw();
    }
    if (act === 'del' && selected >= 0) { pushHistory(); boxes.splice(selected, 1); selected = -1; return draw(); }
    if (act === 'undo' && history.length) { boxes = JSON.parse(history.pop()); selected = -1; return draw(); }
    if (act === 'clear') { pushHistory(); boxes = []; selected = -1; return draw(); }
    if (act === 'revert') {
      return act1(a, async () => {
        const r = await api(`/api/submissions/${sub.id}/redact-revert`, { body: { file: att.file } });
        delete att.orig; att.boxes = [];
        onSaved(r.file, false);
        toast('↩︎ Przywrócono oryginał zdjęcia');
        close();
      });
    }
    if (act === 'save') {
      if (!boxes.length) return setStatus('Nie ma nic do zakrycia – zaznacz fragment albo kliknij „Anuluj”.', 'bad');
      return act1(a, async () => {
        setStatus('<span class="spinner"></span> Zapisuję…');
        const r = await api(`/api/submissions/${sub.id}/redact`, { body: { file: att.file, boxes } }); // zakrycie nakłada serwer na pełnej rozdzielczości
        att.orig = baseFile; att.boxes = boxes;
        onSaved(r.file, true);
        toast('🛡️ Zapisano – do posta pójdzie zakryta wersja');
        close();
      });
    }
  });
}

function lightbox(src) {
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img src="${esc(src)}" alt=""><button class="close" aria-label="Zamknij">✕</button>`;
  box.addEventListener('click', () => box.remove());
  document.body.appendChild(box);
}

async function act1(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (err) { toast(err.message); } finally { btn.disabled = false; }
}

function removeCard(id) {
  const c = cards.get(id);
  if (c) { c.el.remove(); cards.delete(id); }
  if (!cards.size && isInboxTab()) render();
  refreshStatus();
}

// ---------- Rozmowy (wątki) ----------
const REASON = {
  conversation: '💬 Rozmowa', after_published: '💬 Pytanie po publikacji', after_rejected: '💬 Pytanie po odrzuceniu',
  after_commercial: '💬 Po ofercie reklamy', after_handled: '💬 Pytanie',
};
const STATUS_LABEL = {
  published: '✅ opublikowane', rejected: '⛔ odrzucone', commercial: '💰 komercyjne', handled: '✋ obsłużone',
  queued: '🕒 w kolejce', new: '⏳ czeka na decyzję', conversation: '💬 rozmowa', failed: '⚠️ błąd publikacji',
};
const KIND_LABEL = { auto_published: '🤖 podziękowanie po publikacji', auto_deleted: '🤖 informacja o usunięciu posta', auto_reject: '🤖 odrzucenie', auto_commercial: '🤖 oferta reklamy', system: '⚙️', reply: '' };
const threadCards = new Map();

// Link do posta działający też na telefonie (samo „strona_post” otwiera się tylko na komputerze).
function fbPostUrl(id) {
  const m = /^\d+_(\d+)$/.exec(String(id || ''));
  return m && status.postUrlBase ? status.postUrlBase + m[1] : `https://www.facebook.com/${id}`;
}

function postLink(sub) {
  return sub?.fb_post_id && !String(sub.fb_post_id).startsWith('DEMO')
    ? `<a href="${esc(fbPostUrl(sub.fb_post_id))}" target="_blank" rel="noopener">zobacz post ↗</a>` : '';
}

function renderThreads(items) {
  if (!items.length) {
    threadCards.clear();
    main.innerHTML = `<div class="empty">Brak otwartych rozmów 💬<br><small>Tu trafiają pytania do admina i prośby po publikacji lub odrzuceniu. Podziękowania („dzięki”, 👍) nie trafiają nigdzie.</small></div>`;
    return;
  }
  $('.empty', main)?.remove();
  const ids = new Set(items.map((t) => t.sender_id));
  for (const [id, c] of threadCards) if (!ids.has(id)) { c.el.remove(); threadCards.delete(id); }
  let prev = $('#threadsHead', main);
  for (const t of items) {
    const sig = `${t.updated_at}|${t.history.length}`;
    let c = threadCards.get(t.sender_id);
    if (!c) {
      c = { el: document.createElement('div'), sig: null };
      c.el.className = 'card thread';
      threadCards.set(t.sender_id, c);
    }
    const typing = $('.reply', c.el)?.value.trim() || $('.sub-slot', c.el)?.innerHTML || c.el.contains(document.activeElement) || c.files?.length;
    if (c.sig !== sig && !typing) { fillThread(c, t); c.sig = sig; }
    // Przenosimy kartę tylko, gdy stoi w złym miejscu – przeniesienie zabiera kursor z pola tekstowego.
    if (prev ? prev.nextElementSibling !== c.el : main.firstElementChild !== c.el) { if (prev) prev.after(c.el); else main.prepend(c.el); }
    prev = c.el;
  }
  // Pasek na górze: zamknięcie wszystkich rozmów jednym kliknięciem.
  let head = $('#threadsHead', main);
  if (!head) {
    head = document.createElement('div');
    head.id = 'threadsHead';
    head.className = 'card list-head';
    head.innerHTML = '<span class="stat"></span><button class="btn danger small">🧹 Zamknij wszystkie</button>';
    $('button', head).onclick = (e) => {
      if (!confirm('Zamknąć wszystkie otwarte rozmowy?\n\nZnikną z „Rozmów”, ale wiadomości zostają w skrzynce strony na Facebooku. Gdy ktoś napisze ponownie, rozmowa wróci.')) return;
      act1(e.target, async () => {
        const r = await api('/api/threads/close-all', { body: {} });
        toast(`🧹 Zamknięto ${r.closed} rozmów`);
        await refreshStatus();
        render();
      });
    };
  }
  $('.stat', head).innerHTML = `Otwarte rozmowy: <b>${items.length}</b>`;
  if (main.firstElementChild !== head) main.prepend(head);
}

function bubble(m) {
  const imgs = (m.attachments || []).filter((a) => a.type === 'image' && a.file);
  const other = (m.attachments || []).filter((a) => a.type !== 'image');
  const kindLabel = String(m.kind || '').startsWith('preset_') ? `📋 ${presetById(m.kind.slice(7))?.name || 'szablon'}` : KIND_LABEL[m.kind];
  const label = m.direction === 'out' && kindLabel ? `<div class="b-label">${esc(kindLabel)}</div>` : '';
  return `<div class="b ${m.direction === 'out' ? 'out' : 'in'}">
    ${label}
    ${m.text ? `<div class="b-text">${esc(m.text)}</div>` : ''}
    ${imgs.length ? `<div class="b-imgs">${imgs.map((a) => `<img src="/media/${esc(a.file)}" data-act="zoom" data-src="/media/${esc(a.file)}" alt="">`).join('')}</div>` : ''}
    ${other.length ? `<div class="b-text muted">${other.map((a) => (a.type === 'sticker' ? '👍' : `[${esc(a.type)}]`)).join(' ')}</div>` : ''}
    <div class="b-time">${fmtShort(m.created_at)}</div>
  </div>`;
}

function fillThread(c, t) {
  const el = c.el;
  const sub = t.submission;
  const canReply = t.last_in_at && Date.now() - t.last_in_at < 24 * 3600 * 1000;
  const left = t.last_in_at ? t.last_in_at + 24 * 3600 * 1000 - Date.now() : 0;
  const timer = canReply
    ? `<span class="timer${left < 3 * 3600000 ? ' late' : ''}">⏱ ${Math.floor(left / 3600000)}h</span>`
    : '<span class="timer late">⏱ po 24h</span>';
  el.innerHTML = `
    <div class="top">
      <span class="badge v-conversation">${REASON[t.reason] || '💬 Rozmowa'}</span>
      <span class="meta-r">${esc(t.sender_name || 'Użytkownik FB')} · ${t.last_in_at ? fmtShort(t.last_in_at) : ''} ${timer}</span>
    </div>
    ${t.summary ? `<div class="summary">🤖 ${esc(t.summary.replace(/^\[DEMO[^\]]*\]\s*/, ''))}</div>` : ''}
    ${sub && sub.status !== 'conversation' ? `<div class="ctx">Dotyczy zgłoszenia: <b>${STATUS_LABEL[sub.status] || esc(sub.status)}</b> ${postLink(sub)}
      <div class="ctx-text">${esc((sub.final_text || sub.original_text || '').slice(0, 160))}${(sub.final_text || sub.original_text || '').length > 160 ? '…' : ''}</div></div>` : ''}
    <div class="chat">${t.history.map(bubble).join('')}</div>
    ${canReply ? `${quickReplies(t.preset, 'tpl')}<textarea class="reply" rows="2" placeholder="Napisz odpowiedź albo wybierz szybką odpowiedź… (zdjęcie możesz przeciągnąć tutaj)"></textarea><div class="att"></div><input type="file" class="att-input" accept="image/*" multiple hidden>` : '<div class="notice info">Minęło 24 h od ostatniej wiadomości – Facebook pozwala odpisać już tylko ze skrzynki strony.</div>'}
    <div class="decide">
      ${canReply ? '<button class="btn primary grow" data-act="send">📤 Wyślij</button><button class="btn icon" data-act="attach" title="Dodaj zdjęcie">📎</button>' : `<a class="btn primary grow" href="${inboxUrl()}" target="_blank" rel="noopener">💬 Odpowiedz w skrzynce</a>`}
      <button class="btn" data-act="close" title="Sprawa załatwiona">✅ Zamknij</button>
      <button class="btn icon" data-act="more" title="Więcej opcji">⋯</button>
    </div>
    <div class="sub-slot"></div>`;
  const chat = $('.chat', el);
  requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; }); // po wstawieniu karty na stronę
  const ta = $('.reply', el);
  if (ta) ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; });
  const slot = $('.sub-slot', el);
  const psid = encodeURIComponent(t.sender_id);

  // Zdjęcia do wysłania: przycisk 📎, przeciągnięcie na kartę albo wklejenie (Cmd+V) w pole odpowiedzi.
  c.files = c.files || [];
  const att = $('.att', el);
  const drawAtt = () => {
    if (!att) return;
    att.innerHTML = c.files.map((f, i) => `<div class="att-item"><img src="${f.url}" alt=""><button class="att-x" data-act="att-rm" data-i="${i}" title="Usuń zdjęcie">✕</button></div>`).join('');
  };
  const addFiles = (list) => {
    if (!canReply) return toast('Minęło 24 h – zdjęcie wyślesz już tylko ze skrzynki strony');
    const imgs = [...list].filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return toast('To nie jest zdjęcie');
    for (const f of imgs) if (c.files.length < 5) c.files.push({ file: f, url: URL.createObjectURL(f) });
    if (c.files.length >= 5 && imgs.length > 1) toast('Naraz najwyżej 5 zdjęć');
    drawAtt();
  };
  drawAtt();
  const inp = $('.att-input', el);
  if (inp) inp.onchange = () => { addFiles(inp.files); inp.value = ''; };
  if (ta) ta.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addFiles(f); } });
  el.ondragover = (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); el.classList.add('drop'); } };
  el.ondragleave = (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); };
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove('drop'); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); };

  el.onclick = async (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'zoom') return lightbox(a.dataset.src);
    if (act === 'tpl') {
      const p = presetById(a.dataset.preset);
      if (p && ta) { ta.value = p.text; ta.dispatchEvent(new Event('input')); ta.focus(); }
      return;
    }
    if (act === 'attach') return inp?.click();
    if (act === 'att-rm') { const [f] = c.files.splice(Number(a.dataset.i), 1); if (f) URL.revokeObjectURL(f.url); return drawAtt(); }
    if (act === 'send') {
      return act1(a, async () => {
        if (!ta.value.trim() && !c.files.length) throw new Error('Wpisz treść albo dodaj zdjęcie.');
        const images = await Promise.all(c.files.map(({ file }) => new Promise((ok, bad) => {
          const r = new FileReader();
          r.onload = () => ok({ mime: file.type, data: String(r.result).split(',')[1] });
          r.onerror = bad;
          r.readAsDataURL(file);
        })));
        await api(`/api/threads/${psid}/reply`, { body: { text: ta.value, images } });
        ta.value = '';
        for (const f of c.files) URL.revokeObjectURL(f.url);
        c.files = [];
        toast('📤 Wysłano');
        c.sig = null;
        tick();
      });
    }
    if (act === 'close') {
      return act1(a, async () => {
        await api(`/api/threads/${psid}/close`, { body: {} });
        c.el.remove(); threadCards.delete(t.sender_id);
        if (!threadCards.size) render();
        refreshStatus();
        const tt = $('#toast');
        toast('✅ Rozmowa zamknięta');
        const b = document.createElement('button');
        b.textContent = 'Cofnij';
        b.onclick = async () => { tt.classList.remove('show'); await api(`/api/threads/${psid}/reopen`, { body: {} }); tick(); };
        tt.appendChild(b); tt.classList.add('has-action');
      });
    }
    if (act === 'more') {
      if (slot.innerHTML) { slot.innerHTML = ''; return; }
      slot.innerHTML = `<div class="sub-panel menu">
        <a class="btn" href="${inboxUrl()}" target="_blank" rel="noopener">💬 Otwórz w skrzynce Facebooka</a>
        ${sub?.status === 'published' ? '<button class="btn" data-act="edit-pub">✏️ Popraw opublikowany post</button>' : ''}
        <button class="btn" data-act="to-post">📝 To jednak post – przenieś do decyzji</button></div>`;
      return;
    }
    if (act === 'edit-pub') {
      slot.innerHTML = `<div class="sub-panel">
        <div class="label"><span>Treść opublikowanego posta – po zapisaniu zmieni się na Facebooku</span></div>
        <textarea class="msg">${esc(sub.final_text || '')}</textarea>
        <div class="row"><button class="btn primary grow" data-act="edit-pub-go">💾 Zapisz poprawkę</button><button class="btn" data-act="cancel">Anuluj</button></div></div>`;
      return;
    }
    if (act === 'edit-pub-go') {
      return act1(a, async () => {
        await api(`/api/submissions/${sub.id}/edit-published`, { body: { text: $('.msg', slot).value } });
        slot.innerHTML = '';
        toast('✏️ Post poprawiony na Facebooku');
        c.sig = null;
        tick();
      });
    }
    if (act === 'to-post') {
      return act1(a, async () => {
        await api(`/api/threads/${psid}/to-post`, { body: {} });
        c.el.remove(); threadCards.delete(t.sender_id);
        if (!threadCards.size) render();
        refreshStatus();
        toast('📝 Przeniesiono do „Do decyzji”');
      });
    }
    if (act === 'cancel') slot.innerHTML = '';
  };
}

// ---------- Skrzynka: wszystkie osoby + wyszukiwarka + pełna historia ----------
let mailboxQ = '';
let mailboxPerson = null;
const pageInboxUrl = (psid) => `https://business.facebook.com/latest/inbox/all/?asset_id=${encodeURIComponent(status.pageId || '')}&mailbox_id=${encodeURIComponent(status.pageId || '')}&selected_item_id=${encodeURIComponent(psid)}&thread_type=FB_MESSAGE`;

// Podświetla znalezioną frazę (bez względu na wielkość liter i polskie znaki).
const foldStr = (s) => Array.from(String(s || ''), (ch) => {
  if (ch.length !== 1) return ch;
  const c = ch.toLowerCase();
  if (c.length !== 1) return ch;
  return c === 'ł' ? 'l' : c.normalize('NFD')[0];
}).join('');
function highlight(text, q) {
  const t = String(text || '');
  const needle = foldStr(q.trim());
  if (!needle) return esc(t);
  const f = foldStr(t);
  let out = '', i = 0, idx;
  while ((idx = f.indexOf(needle, i)) >= 0) {
    out += esc(t.slice(i, idx)) + `<mark>${esc(t.slice(idx, idx + needle.length))}</mark>`;
    i = idx + needle.length;
  }
  return out + esc(t.slice(i));
}

async function renderMailbox() {
  const focused = document.activeElement?.id === 'mbq';
  const data = await api(`/api/mailbox?q=${encodeURIComponent(mailboxQ)}`);
  const listHtml = data.people.length ? data.people.map((p) => `
    <button class="person" data-psid="${esc(p.sender_id)}">
      <div class="p-top">
        <b class="p-name">${p.nameHit ? highlight(p.name, mailboxQ) : esc(p.name || 'Użytkownik FB')}</b>
        <span class="p-time">${fmtShort(p.last_at)}</span>
      </div>
      ${p.matches?.length ? p.matches.map((m) => `<div class="p-snip">${m.where === 'out' ? '↩︎ ' : m.where === 'post' ? '📰 ' : ''}${highlight(m.text, mailboxQ)}</div>`).join('')
        : `<div class="p-snip muted">${p.last_dir === 'out' ? 'Ty: ' : ''}${esc(String(p.last_text || '').slice(0, 110))}</div>`}
      <div class="p-meta">${p.count} ${p.count === 1 ? 'wiadomość' : p.count < 5 ? 'wiadomości' : 'wiadomości'}${p.pending ? ` · <span class="tag warn">⏳ ${p.pending} do decyzji</span>` : ''}${p.open ? ' · <span class="tag">💬 otwarta rozmowa</span>' : ''}</div>
    </button>`).join('')
    : `<div class="empty">${mailboxQ ? `Nic nie znaleziono dla „${esc(mailboxQ)}”.` : 'Skrzynka jest pusta – pojawią się tu wszystkie osoby, które napiszą do strony.'}</div>`;
  main.innerHTML = `
    <div class="mb-search">
      <input type="search" id="mbq" placeholder="🔍 Szukaj po treści wiadomości lub imieniu i nazwisku…" value="${esc(mailboxQ)}" autocomplete="off">
      <div class="stat">${mailboxQ ? `Znaleziono osób: <b>${data.total}</b>` : `Wszystkie osoby: <b>${data.total}</b> · od najnowszej aktywności`}</div>
    </div>
    <div class="people">${listHtml}</div>`;
  const inp = $('#mbq');
  if (focused) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  let t;
  inp.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => { mailboxQ = inp.value; renderMailbox(); }, 300);
  });
  main.onclick = (e) => {
    const b = e.target.closest('.person');
    if (!b) return;
    mailboxPerson = b.dataset.psid;
    window.scrollTo(0, 0);
    renderPerson(mailboxPerson);
  };
}

async function renderPerson(psid) {
  const d = await api(`/api/mailbox/${encodeURIComponent(psid)}`);
  // Tylko opublikowane posty (bez odrzuconych, rozmów itp.).
  const posts = d.submissions.filter((s) => s.status === 'published');
  const subHtml = posts.length ? posts.map((s) => `
    <div class="sub-row">
      <span class="stat">${fmt(s.published_at || s.created_at)}</span> ${postLink(s)}
      <div class="sub-text">${highlight(String(s.final_text || s.original_text || '(tylko zdjęcia)').slice(0, 220), mailboxQ)}</div>
    </div>`).join('') : '<div class="stat">Brak opublikowanych postów.</div>';
  const fbBtn = (link) => link
    ? `<a class="btn primary" href="${esc(link)}" target="_blank" rel="noopener">👤 Otwórz rozmowę na Facebooku</a>`
    : `<a class="btn primary" href="${pageInboxUrl(psid)}" target="_blank" rel="noopener">👤 Otwórz w skrzynce Meta</a>`;
  main.innerHTML = `
    <button class="ghost small back" data-act="back">← Wróć do skrzynki</button>
    <div class="card person-card">
      <div class="top"><h2 style="margin:0">${esc(d.name || 'Użytkownik FB')}</h2>
        <span class="meta-r">${d.messages.length} wiad. · ${posts.length} post${posts.length === 1 ? '' : posts.length > 1 && posts.length < 5 ? 'y' : 'ów'}</span></div>
      <div class="actions" id="fbLinks">${fbBtn(d.fb_link)}</div>
      <div class="stat" id="fbHint">${d.fb_link ? 'Link prowadzi do rozmowy w skrzynce strony – stamtąd jednym kliknięciem przejdziesz na profil tej osoby.' : '<span class="spinner"></span> Szukam rozmowy na Facebooku…'}</div>
    </div>
    <div class="card"><h2>Historia wiadomości</h2>
      <div class="chat full">${d.messages.map((m) => bubble({ ...m, text: m.text }).replace(/<div class="b-text">([\s\S]*?)<\/div>/, (_, inner) => `<div class="b-text">${mailboxQ ? highlight(m.text, mailboxQ) : inner}</div>`)).join('') || '<div class="stat">Brak wiadomości.</div>'}</div>
    </div>
    <div class="card"><h2>Posty tej osoby</h2>${subHtml}</div>`;
  const chat = $('.chat.full', main);
  const firstMark = $('mark', chat);
  requestAnimationFrame(() => { if (firstMark) firstMark.scrollIntoView({ block: 'center' }); else chat.scrollTop = chat.scrollHeight; });
  main.onclick = (e) => {
    const a = e.target.closest('[data-act]');
    if (a?.dataset.act === 'back') { mailboxPerson = null; renderMailbox(); return; }
    if (a?.dataset.act === 'zoom') lightbox(a.dataset.src);
  };
  if (!d.fb_link) {
    try {
      const p = await api(`/api/mailbox/${encodeURIComponent(psid)}/facebook`, { body: {} });
      if (mailboxPerson !== psid) return;
      $('#fbLinks').innerHTML = fbBtn(p?.fb_link);
      $('#fbHint').innerHTML = p?.fb_link ? 'Link prowadzi do rozmowy w skrzynce strony – stamtąd jednym kliknięciem przejdziesz na profil tej osoby.'
        : 'Nie udało się pobrać linku do rozmowy – przycisk otworzy skrzynkę Meta Business Suite.';
      if (p?.name && !d.name) $('.person-card h2').textContent = p.name;
    } catch {
      $('#fbHint').textContent = 'Nie udało się połączyć z Facebookiem – przycisk otworzy skrzynkę Meta Business Suite.';
    }
  }
}

// ---------- Statystyki zgodności AI ----------
const DECISION_LABEL = { publish: '✅ zatwierdzone', reject: '⛔ odrzucone', commercial: '💰 reklama', conversation: '💬 rozmowa', handled: '✋ obsłużone' };
const VERDICT_SHORT = { publish: '✅ Do publikacji', needs_edit: '✏️ Wymaga poprawek', reject: '⛔ Odrzucić', commercial: '💰 Komercyjne', conversation: '💬 Rozmowa', manual_check: '👀 Sprawdź ręcznie' };
function renderStats(st) {
  const fromTxt = new Date(st.from).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'long' });
  const fromLine = `<div class="stat muted">Liczone od ${fromTxt}${st.from === st.statsFrom ? ' (starsze statystyki wyzerowane)' : ''}.</div>`;
  if (!st.withAi) return `${fromLine}<div class="stat">Brak decyzji z oceną AI w tym okresie.</div>`;
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  const cols = Object.keys(DECISION_LABEL);
  const rows = Object.keys(VERDICT_SHORT).filter((v) => st.matrix[v]);
  const t = st.auto.textOnly;
  const cats = Object.entries(st.disagreeByCat).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return `${fromLine}
    <div class="kpis">
      <div class="kpi"><div class="kpi-v">${st.agreePct != null ? st.agreePct + '%' : '–'}</div><div class="kpi-l">zgodności (${st.agree} z ${st.judged})</div></div>
      <div class="kpi"><div class="kpi-v">${st.withAi}</div><div class="kpi-l">decyzji z oceną AI</div></div>
      <div class="kpi"><div class="kpi-v">${st.preset.pairs ? pct(st.preset.agree, st.preset.pairs) : '–'}</div><div class="kpi-l">trafnych podpowiedzi szablonu</div></div>
    </div>
    <div class="label">AI proponowało → Ty zrobiłeś</div>
    <div class="table-wrap"><table class="matrix">
      <tr><th></th>${cols.map((c) => `<th>${DECISION_LABEL[c]}</th>`).join('')}</tr>
      ${rows.map((v) => `<tr><th>${VERDICT_SHORT[v]}</th>${cols.map((c) => {
        const n = st.matrix[v][c] || 0;
        const good = { publish: ['publish'], needs_edit: ['publish'], reject: ['reject'], commercial: ['commercial'], conversation: ['conversation', 'handled'] }[v]?.includes(c);
        return `<td class="${n ? (good ? 'ok' : v === 'manual_check' ? '' : 'bad') : 'zero'}">${n || '·'}</td>`;
      }).join('')}</tr>`).join('')}
    </table></div>
    <div class="label">Gdyby automat publikował sam „✅ Do publikacji” bez zdjęć</div>
    <div class="stat">${t.total ? `<b>${t.total}</b> takich wiadomości: <b>${t.ok}</b> zatwierdziłeś bez zmian (${pct(t.ok, t.total)}), <b>${t.edited}</b> poprawiałeś tekst, <b>${t.wrong}</b> ${t.wrong === 1 ? 'nie przeszła' : 'nie przeszło'} (byłby błąd automatu).` : 'Jeszcze brak takich wiadomości.'}
      ${st.auto.withImages.total ? `<br>Ze zdjęciami: ${st.auto.withImages.total}, z czego bez żadnych poprawek: ${st.auto.withImages.ok}.` : ''}</div>
    ${cats.length ? `<div class="label">Najczęstsze rozbieżności – kategorie</div><div class="stat">${cats.map(([k, n]) => `${esc(CATEGORY[k] || k)}: <b>${n}</b>`).join(' · ')}</div>` : ''}
    ${st.manualCheck ? `<div class="stat" style="margin-top:6px">„👀 Sprawdź ręcznie” (nie liczone do zgodności): ${st.manualCheck}</div>` : ''}`;
}

// ---------- Pozostałe listy ----------
function renderPosts(lists) {
  const items = lists.flat();
  const autoOn = settingsCache?.auto_publish === '1';
  const rejectedAll = status?.counts?.rejected || 0;
  const section = (kind, title, list, empty, tools = '') => `<section class="sec sec-${kind}"><div class="sec-head"><h2>${title}</h2>${tools}</div>${
    list.length ? list.map(listCard).join('') : `<div class="card stat">${empty}</div>`}</section>`;
  let body;
  if (tab === 'posts') {
    const [failed, queued, published] = lists;
    body = (failed.length ? section('failed', `⚠️ Błędy publikacji (${failed.length})`, failed, '') : '')
      + section('queued', `🕒 W KOLEJCE – jeszcze nie wyszły (${queued.length})`, queued, 'Kolejka jest pusta.',
        `<span class="stat">odstęp ${esc(settingsCache.interval_minutes)} min</span>${queued.length ? '<button class="ghost small" id="reflow">Przelicz kolejkę</button>' : ''}`)
      + section('published', '✅ OPUBLIKOWANE – już na stronie', published, 'Nic jeszcze nie opublikowano.');
  } else {
    body = `<div class="card auto-head">
        <label class="switch-row"><input type="checkbox" id="autoToggle" ${autoOn ? 'checked' : ''}>
          <span><b>${autoOn ? '🟢 Automat WŁĄCZONY' : '🔴 Automat WYŁĄCZONY'}</b></span></label>
        <details class="stat"><summary>Co robi automat?</summary>AI samo publikuje tylko bardzo bezpieczne posty: sam tekst (bez zdjęć i wideo), proste pytania, polecenia, pilna pomoc, szukanie towarzystwa, zgubione/znalezione, podziękowania – po dwóch niezależnych ocenach AI. Ogłoszeniom „kupię / sprzedam / oddam” samo odpisuje szablonem „Do grupy”. Gdy ktoś daje pracę albo jej szuka, a brakuje stawki, godzin, miejsca lub kontaktu, prosi o uzupełnienie szablonem „Dam pracę” lub „Szukam pracy” (raz, odpowiedź autora trafia do Ciebie), a prośby o leki odrzuca szablonem „Leki” (jeśli masz go w Ustawieniach). Gdy wyślesz komuś „Reklama”, a ta osoba odpisze krótko „tak” albo poprosi o cennik, automat sam wyśle szablon „Cennik”; innych jej wiadomości nie ocenia przez 48 godzin. Każdy post do publikacji czeka w kolejce min. 15 min – możesz go wstrzymać albo usunąć już po publikacji.</details></div>`
      + section(...{
        closed: ['closed', '⛔ ODRZUCONE – nie poszły na stronę', items, 'Brak odrzuconych.'],
        rejected_auto: ['closed', '🤖 ODRZUCIŁ AUTOMAT', items, 'Automat jeszcze nic nie odrzucił.'],
        auto_posts: ['published', '🤖 PUŚCIŁ AUTOMAT', items, 'Automat jeszcze nic nie puścił.'],
      }[tab])
      + (tab === 'closed' && rejectedAll ? `<div class="card list-head"><span class="stat">Odrzucone i obsłużone: <b>${rejectedAll}</b> · lista pokazuje 100 najnowszych · trzymane maks. 180 dni</span>
         <button class="btn danger small" id="clearRejected">🗑 Wyczyść odrzucone</button></div>` : '');
  }
  main.innerHTML = postTabsBar() + body;
  $('#autoToggle')?.addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (!on && !confirm('Wyłączyć automatyczną publikację? Posty, które już czekają w kolejce, zostaną – możesz je wstrzymać w „Kolejka i opublikowane”.')) { e.target.checked = true; return; }
    settingsCache = await api('/api/settings', { method: 'PUT', body: { auto_publish: on ? '1' : '0' } });
    toast(on ? '🟢 Automat włączony' : '🔴 Automat wyłączony');
    render();
  });
  $('#reflow')?.addEventListener('click', async () => { await api('/api/queue/reflow', { body: {} }); toast('Przeliczono kolejkę'); render(); });
  $('#clearRejected')?.addEventListener('click', (e) => {
    if (!confirm(`Usunąć na stałe ${rejectedAll} odrzuconych wiadomości razem ze zdjęciami i historią?\n\nTego nie da się cofnąć.`)) return;
    act1(e.target, async () => {
      const r = await api('/api/submissions/clear-rejected', { body: {} });
      toast(`🗑 Usunięto ${r.deleted} odrzuconych wiadomości`);
      await refreshStatus();
      render();
    });
  });
  main.onclick = async (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const id = a.closest('[data-id]').dataset.id;
    const map = { restore: 'restore', now: 'publish-now', 'delete-pub': 'delete-published' };
    if (a.dataset.act === 'delete-pub' && !confirm('Usunąć ten post z Facebooka? Tego nie da się cofnąć.\n\nJeśli Facebook pozwoli, autor dostanie wiadomość o usunięciu.')) return;
    const card = a.closest('[data-id]');
    if (a.dataset.act === 'edit-pub') {
      const s = items.find((x) => String(x.id) === id);
      $('.edit-slot', card).innerHTML = `<div class="sub-panel">
        <div class="label"><span>Treść posta – po zapisaniu zmieni się na Facebooku</span></div>
        <textarea class="msg">${esc(s.final_text || '')}</textarea>
        <div class="row"><button class="btn primary grow" data-act="edit-pub-go">💾 Zapisz poprawkę</button><button class="btn" data-act="edit-cancel">Anuluj</button></div></div>`;
      return;
    }
    if (a.dataset.act === 'edit-cancel') { $('.edit-slot', card).innerHTML = ''; return; }
    if (a.dataset.act === 'edit-pub-go') {
      return act1(a, async () => {
        await api(`/api/submissions/${id}/edit-published`, { body: { text: $('.msg', card).value } });
        toast('✏️ Post poprawiony na Facebooku');
        render();
      });
    }
    await act1(a, async () => {
      let notice = '';
      if (a.dataset.act === 'retry') {
        const s = items.find((x) => String(x.id) === id);
        await api(`/api/submissions/${id}/approve`, { body: { text: s.final_text, images: s.final_images || [], now: true } });
      } else {
        notice = (await api(`/api/submissions/${id}/${map[a.dataset.act]}`, { body: {} }))?.notice || '';
      }
      toast({ restore: 'Przywrócono do „Do decyzji”', now: 'Publikuję w ciągu kilkunastu sekund', retry: 'Ponawiam publikację', 'delete-pub': `🗑 Usunięto z Facebooka${notice ? ` · ${notice}` : ''}` }[a.dataset.act]);
      await refreshStatus();
      render();
    });
  };
}

// Karta posta w zakładce „Posty”: co się stało, kiedy, kto (Ty czy automat) i co można z tym zrobić.
function listCard(s) {
  const imgs = (s.final_images && s.final_images.length ? s.final_images : (s.attachments || []).filter((a) => a.type === 'image' && a.file).map((a) => a.file));
  const flags = String(s.flags || '').split(',');
  const has = (f) => flags.includes(f);
  const st = s.status;
  const text = ['queued', 'publishing', 'published', 'failed'].includes(st) || has('deleted') ? (s.final_text || s.original_text) : s.original_text;
  const byAuto = has('auto') || has('auto_grupa') || has('auto_leki') || has('auto_praca') || has('auto_cennik');
  const RESTORE = '<button class="btn" data-act="restore">↩︎ Przywróć do decyzji</button>';
  let what, when = s.decided_at, extra = '', actions = RESTORE;
  if (st === 'queued' || st === 'publishing') {
    what = st === 'publishing' ? '🚀 Publikuję…' : `🕒 W kolejce, wyjdzie ${fmt(s.scheduled_at)}`;
    when = null;
    actions = st === 'publishing' ? '' : '<button class="btn" data-act="now">🚀 Opublikuj teraz</button><button class="btn" data-act="restore">✋ Wstrzymaj (do decyzji)</button>';
  } else if (st === 'published') {
    what = '✅ Opublikowany'; when = s.published_at;
    extra = s.fb_post_id && !s.fb_post_id.startsWith('DEMO') ? `<a href="${esc(fbPostUrl(s.fb_post_id))}" target="_blank" rel="noopener">zobacz na FB ↗</a>` : '<span>(tryb demo – nie wysłano na FB)</span>';
    actions = '<button class="btn" data-act="edit-pub">✏️ Popraw post</button><button class="btn danger" data-act="delete-pub">🗑 Usuń z FB</button>';
  } else if (st === 'failed') {
    what = '⚠️ Błąd publikacji'; extra = `<span class="error-text">${esc(s.publish_error)}</span>`;
    actions = `<button class="btn primary" data-act="retry">Ponów publikację</button>${RESTORE}`;
  } else if (st === 'new') {
    what = '↩︎ Czeka w „Do decyzji”'; when = null; actions = '';
  } else if (has('deleted')) what = '🗑 Usunięty z Facebooka';
  else if (has('auto_leki')) what = '💊 Odrzucony – leki';
  else if (has('auto_praca')) what = '💼 Praca – prośba o uzupełnienie';
  else if (has('auto_cennik')) what = '💰 Wysłany cennik';
  else if (has('auto_grupa')) what = '👥 Odesłany na grupę';
  else what = { rejected: '⛔ Odrzucony', handled: '✔️ Obsłużony ręcznie', commercial: '💰 Uznany za reklamę', conversation: '💬 Potraktowany jako rozmowa' }[st] || st;
  if (s.reply_sent && s.reply_sent !== 'usunięto z Facebooka') extra += `<span>Wiadomość: ${esc(s.reply_sent)}</span>`;
  if (byAuto && s.ai_result?.auto_note) extra += `<span class="stat">${esc(s.ai_result.auto_note)}</span>`;
  const meta = `<b class="what">${what}</b>${when ? `<span>${fmt(when)}</span>` : ''}${byAuto ? '<span class="auto-tag">🤖 automat</span>' : ''}${extra}`;
  return `<div class="card" data-id="${s.id}">
    <div class="meta">${meta}</div>
    <div class="meta"><span>#${s.id}</span><span>${esc(s.sender_name || '')}</span></div>
    <div class="post-text">${esc(text || '(bez tekstu)')}</div>
    ${imgs.length ? `<div class="thumbs">${imgs.map((f) => {
      if (!String(f).startsWith('video:')) return `<img src="/media/${esc(f)}" alt="">`;
      const v = (s.attachments || [])[Number(f.slice(6))];
      return v ? `<video controls playsinline preload="metadata" src="${esc(videoSrc(v))}"></video>` : '';
    }).join('')}</div>` : ''}
    ${actions ? `<div class="actions">${actions}</div>` : ''}
    <div class="edit-slot"></div>
  </div>`;
}

// ---------- Koszty AI: osobno Sonnet (od 23 grudnia) i Opus (1–22 grudnia, zamknięte) ----------
let costTab = 'sonnet';
function costCard() {
  const c = status.costs[costTab];
  const chip = (k, l) => `<button class="chip-btn${costTab === k ? ' on' : ''}" data-cost="${k}">${l}</button>`;
  const body = !c.started ? 'Liczenie zacznie się <b>23 grudnia o północy</b>.'
    : `${costTab === 'opus' ? 'Od 1 do 22 grudnia (zamknięte, już się nie zmienia)' : `Od ${fmt(c.from)}`}: <b>${c.usd.toFixed(2)} $</b> · AI oceniło <b>${c.ai}</b> z ${c.count} wiadomości
        ${c.ai ? `<br>💬 Średnio za ocenioną wiadomość: <b>${(c.usd / c.ai * 100).toFixed(1)} centa</b>` : ''}
        <br>📅 Średnio dziennie: <b>${(c.usd / c.days).toFixed(2)} $</b> · <b>${Math.round(c.ai / c.days)}</b> ocenionych (wszystkich przychodzi ${Math.round(c.count / c.days)})`;
  return `<h2>💵 Koszty AI</h2>
      <div class="job-subtabs">${chip('sonnet', 'Sonnet – od 23 grudnia')}${chip('opus', 'Opus – 1–22 grudnia')}</div>
      <div class="stat">${body}</div>
      ${costTab === 'sonnet' ? `<div class="stat">Razem z krótkimi dopiskami, które ocenia tańszy Haiku.</div>
      ${c.started ? '<div class="actions"><button class="ghost small" id="costReset">Wyzeruj licznik Sonneta</button></div>' : ''}` : ''}`;
}
function bindCostCard() {
  for (const b of document.querySelectorAll('[data-cost]')) b.onclick = () => { costTab = b.dataset.cost; $('#costCard').innerHTML = costCard(); bindCostCard(); };
  if ($('#costReset')) $('#costReset').onclick = (e) => {
    if (!confirm('Wyzerować licznik Sonneta? Liczenie zacznie się od teraz. Opus zostaje bez zmian.')) return;
    act1(e.target, async () => { await api('/api/cost/reset', { body: {} }); await refreshStatus(); toast('Licznik Sonneta wyzerowany'); $('#costCard').innerHTML = costCard(); bindCostCard(); });
  };
}

// ---------- Ustawienia ----------
async function renderSettings() {
  const s = settingsCache = await api('/api/settings');
  main.innerHTML = `
    <div class="card">
      <h2>Stan systemu</h2>
      <div class="stat">Facebook: <b>${status.fb ? 'połączony ✅' : 'niepodłączony (tryb demo – posty nie trafiają na FB)'}</b></div>
      <div class="stat">AI: <b>${status.ai ? `posty ${esc(status.model)} · dopiski ${esc(status.modelFollowup)} · zdjęcia i wideo bez AI ✅` : 'brak klucza Anthropic (tryb demo – prosta ocena słownikowa)'}</b></div>
      <div class="actions"><button class="btn" id="fbcheck">Sprawdź połączenie z Facebookiem</button></div>
      <div id="fbresult"></div>
    </div>
    <div class="card" id="costCard">${costCard()}</div>
    <div class="card">
      <h2>🔒 Bezpieczeństwo</h2>
      <div id="secBody"><span class="spinner"></span></div>
      <div class="stat" style="margin-top:14px">To urządzenie pamięta logowanie przez 180 dni od ostatniego użycia panelu. Zgubiłeś telefon albo podejrzewasz, że ktoś zna hasło? Wyloguj wszystkie urządzenia – także to.</div>
      <form method="post" action="/logout-all" class="actions" id="logoutAll"><button class="btn" type="submit">Wyloguj wszystkie urządzenia</button></form>
    </div>
    <div class="card">
      <h2>📬 Wiadomości dziennie</h2>
      <div id="dailyBody"><span class="spinner"></span></div>
    </div>
    <div class="card" id="statsCard">
      <h2>📊 Zgodność AI z Twoimi decyzjami</h2>
      <div class="stat">Panel anonimowo zapisuje, co proponowało AI, a co Ty zdecydowałeś (bez treści i danych osób). Po kilku tygodniach zobaczysz, czy automatyczna publikacja ma sens.</div>
      <div class="row" style="display:flex;gap:6px;margin:10px 0">
        ${[7, 30, 90].map((d) => `<button class="chip-btn" data-days="${d}">${d} dni</button>`).join('')}
      </div>
      <div id="statsBody"><span class="spinner"></span></div>
    </div>
    <div class="card">
      <h2>Publikowanie</h2>
      <div class="label">Odstęp między postami (minuty) – posty wychodzą o każdej porze, także w nocy</div>
      <input type="number" min="1" id="interval" value="${esc(s.interval_minutes)}" style="max-width:160px">
    </div>
    <div class="card">
      <h2>Rozmowy</h2>
      <label class="row" style="display:flex;gap:10px;align-items:flex-start;cursor:pointer">
        <input type="checkbox" id="smart" ${s.smart_routing === '1' ? 'checked' : ''} style="margin-top:4px">
        <span><b>Inteligentne rozmowy</b><br><span class="stat">Włączone: wiadomości w ciągu 24 h po decyzji AI rozdziela samo – „dzięki” nigdzie nie trafia, pytania idą do „Rozmów”, a otwarta rozmowa zbiera kolejne wiadomości. Wyłączone: <b>każda wiadomość od razu trafia do „Do decyzji”</b> (oprócz samego „dziękuję” / „ok” po wcześniejszym poście).</span></span>
      </label>
    </div>
    <div class="card">
      <h2>Zasady strony dla AI</h2>
      <div class="stat">AI bierze je pod uwagę przy każdej ocenie. Pisz zwykłym językiem.</div>
      <textarea id="rules" style="min-height:200px">${esc(s.page_rules)}</textarea>
    </div>
    <div class="card">
      <h2>Słowa zakrywane gwiazdkami</h2>
      <div class="stat">Wpisz początki słów, po przecinku: „petard” zakryje petardy, petardami i petardę (np. „pet**dy”). Działa w wersjach poprawionych przez AI i w postach automatu. Oryginał zostaje bez zmian.</div>
      <textarea id="censorWords" style="min-height:60px">${esc(s.censor_words)}</textarea>
      <div class="actions"><button class="btn primary" id="saveCensor">Zapisz słowa</button></div>
    </div>
    <div class="card">
      <h2>Szybkie odpowiedzi</h2>
      <div class="stat">Gotowe wiadomości do wysłania jednym dotknięciem. <b>Kiedy pasuje</b> to wskazówka dla AI – na tej podstawie podpowie ⭐ odpowiedni szablon. Szablon „Odrzucenie” wysyła przycisk ⛔ Odrzuć, a „Reklama” – przycisk 💰 Reklama.</div>
      <div id="presets"></div>
      <div class="actions"><button class="btn" id="addPreset">➕ Dodaj szablon</button></div>
    </div>
    <div class="card">
      <h2>Podziękowanie po publikacji</h2>
      <div class="label"><span>Podziękowanie po publikacji – wysyłane, gdy post wyjdzie z kolejki na stronę. Znacznik <b>{link}</b> zamieni się w link do posta. Puste = nie wysyłaj.</span></div><textarea id="tpub">${esc(s.template_published)}</textarea>
      <div class="label">Podgląd – tak zobaczy to autor na Messengerze:</div>
      <div class="msgr"><div class="msgr-head">Spotted Koszalin</div><div class="bubble" id="tpubPreview"></div></div>
      <h2 style="margin-top:22px">Wiadomość po usunięciu posta</h2>
      <div class="label"><span>Wysyłana do autora, gdy usuniesz jego post przyciskiem „Usuń z FB”. Facebook pozwala na to do 24 h od ostatniej wiadomości autora. <b>{tresc}</b> zamieni się w początek posta. Puste = nie wysyłaj.</span></div><textarea id="tdel">${esc(s.template_deleted)}</textarea>
      <div class="actions"><button class="btn primary" id="save">Zapisz ustawienia</button></div>
    </div>
    <div class="card">
      <h2>Testowa wiadomość</h2>
      <div class="stat">Udaje wiadomość od użytkownika – przydatne zanim podłączymy Facebooka.</div>
      <textarea id="ttext" placeholder="Treść wiadomości…"></textarea>
      <div class="label">Zdjęcia (opcjonalnie)</div><input type="file" id="tfiles" accept="image/jpeg,image/png,image/webp,image/gif" multiple>
      <div class="actions">
        <button class="btn primary" id="tsend">Wyślij do skrzynki</button>
        <button class="btn" id="seed">Dodaj 8 przykładowych wiadomości</button>
      </div>
    </div>`;
  const previewPub = () => {
    const link = 'https://www.facebook.com/spottedkoszalin/posts/pfbid02Xk…';
    let t = $('#tpub').value.trim();
    if (t && !t.includes('{link}')) { const [first, ...rest] = t.split('\n'); t = [first, `Zobacz: {link}`, ...rest].join('\n'); }
    $('#tpubPreview').innerHTML = t
      ? esc(t).replaceAll('{link}', `<a>${link}</a>`).replace(/(https:\/\/buycoffee\.to\/\S+)/g, '<a>$1</a>')
      : '<i>(wyłączone – nic nie zostanie wysłane)</i>';
  };
  $('#tpub').addEventListener('input', previewPub);
  previewPub();
  const presetRow = (p) => `<details class="preset" data-id="${esc(p.id || '')}" ${p.id ? '' : 'open'}>
    <summary><b class="p-title">${esc(p.name || 'Nowy szablon')}</b> <span class="stat">· ${esc(PRESET_ACTION_LABEL[p.action] || '')}</span></summary>
    <div class="grid2">
      <div><div class="label">Nazwa (na przycisku)</div><input type="text" class="p-name" value="${esc(p.name || '')}" maxlength="40"></div>
      <div><div class="label">Co zrobić z wiadomością po wysłaniu</div>
        <select class="p-action">${Object.entries(PRESET_ACTION_LABEL).map(([v, l]) => `<option value="${v}" ${p.action === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="label">Kiedy pasuje (podpowiedź dla AI)</div><textarea class="p-trigger" rows="2">${esc(p.trigger || '')}</textarea>
    <div class="label">Treść wiadomości</div><textarea class="p-text">${esc(p.text || '')}</textarea>
    <div class="actions"><button class="btn danger small" data-del-preset>🗑 Usuń szablon</button></div>
  </details>`;
  $('#presets').innerHTML = (s.presets_list || []).map(presetRow).join('');
  $('#presets').addEventListener('input', (e) => {
    const el = e.target.closest('.preset');
    if (e.target.classList.contains('p-name')) $('.p-title', el).textContent = e.target.value || 'Nowy szablon';
  });
  $('#presets').addEventListener('click', (e) => {
    if (!e.target.closest('[data-del-preset]')) return;
    e.preventDefault();
    const el = e.target.closest('.preset');
    if (confirm(`Usunąć szablon „${$('.p-name', el).value}”? (zmiana zapisze się po „Zapisz ustawienia”)`)) el.remove();
  });
  $('#addPreset').onclick = () => {
    $('#presets').insertAdjacentHTML('beforeend', presetRow({ name: '', action: 'reject', trigger: '', text: '' }));
    $('#presets .preset:last-child .p-name').focus();
  };
  const loadStats = async (days = 30) => {
    document.querySelectorAll('#statsCard [data-days]').forEach((b) => b.classList.toggle('sugg', Number(b.dataset.days) === days));
    const st = await api(`/api/stats?days=${days}`);
    $('#statsBody').innerHTML = renderStats(st);
  };
  $('#statsCard').addEventListener('click', (e) => { const b = e.target.closest('[data-days]'); if (b) loadStats(Number(b.dataset.days)); });
  api('/api/daily').then((days) => {
    const full = days.slice(1).filter((d) => d.received || d.processed); // bez dzisiejszego, niepełnego dnia
    const avg = (k) => (full.length ? Math.round(full.reduce((n, d) => n + d[k], 0) / full.length) : '–');
    const name = (d, i) => (i === 0 ? 'Dziś' : i === 1 ? 'Wczoraj' : new Date(`${d.day}T12:00:00`).toLocaleDateString('pl-PL', { weekday: 'short', day: '2-digit', month: '2-digit' }));
    $('#dailyBody').innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="kpi-v">${days[0].received}</div><div class="kpi-l">przyszło dziś (średnio ${avg('received')} dziennie)</div></div>
        <div class="kpi"><div class="kpi-v">${days[0].processed}</div><div class="kpi-l">załatwiono dziś (średnio ${avg('processed')} dziennie)</div></div>
      </div>
      <div class="table-wrap"><table class="matrix">
        <tr><th></th><th>Przyszło</th><th>Załatwiono</th><th>w tym 🤖 automat</th></tr>
        ${days.map((d, i) => `<tr><th>${name(d, i)}</th><td>${d.received}</td><td>${d.processed}</td><td>${d.auto}</td></tr>`).join('')}
      </table></div>`;
  }).catch(() => { $('#dailyBody').textContent = 'Nie udało się wczytać licznika.'; });
  loadStats(30).catch(() => { $('#statsBody').textContent = 'Nie udało się wczytać statystyk.'; });
  $('#logoutAll').addEventListener('submit', (e) => { if (!confirm('Wylogować wszystkie urządzenia? Trzeba będzie zalogować się od nowa.')) e.preventDefault(); });
  loadSecurity();
  $('#fbcheck').onclick = (e) => act1(e.target, async () => {
    const d = await api('/api/fb-check');
    const ok = (b) => (b ? '✅' : '❌');
    const rows = [];
    if (d.error) rows.push(`❌ ${esc(d.error)}`);
    if (d.tokenOwner) rows.push(`${ok(d.tokenMatchesPage)} Token należy do: <b>${esc(d.tokenOwner.name)}</b> (${esc(d.tokenOwner.id)})${d.tokenMatchesPage ? '' : ` – a FB_PAGE_ID to ${esc(d.pageIdConfigured)}!`}`);
    if (d.tokenOwnerError) rows.push(`❌ Token: ${esc(d.tokenOwnerError)}`);
    if (d.app) rows.push(`Aplikacja: <b>${esc(d.app.name)}</b> (${esc(d.app.id)})`);
    if (d.tokenType) rows.push(`Typ tokenu: <b>${esc(d.tokenType)}</b> · ważny: ${ok(d.valid)} · wygasa: ${esc(d.expires)}`);
    if (d.scopes) rows.push(`Uprawnienia: ${d.scopes.map(esc).join(', ') || '(brak)'}`);
    if (d.missingScopes) rows.push(d.missingScopes.length ? `❌ <b>Brakuje:</b> ${d.missingScopes.map(esc).join(', ')}` : '✅ Wszystkie potrzebne uprawnienia są');
    if (d.debugError || d.appError) rows.push(`⚠️ ${esc(d.debugError || d.appError)}`);
    rows.push(`App Secret: ${ok(d.appSecretConfigured)} · Verify token: ${ok(d.verifyTokenConfigured)}`);
    if (d.testCalls?.length) {
      rows.push('<b>Testowe wywołania API (do App Review):</b>');
      for (const t of d.testCalls) rows.push(`${ok(t.ok)} ${esc(t.label)}${t.ok ? '' : ` – ${esc(t.error)}`}`);
    }
    $('#fbresult').innerHTML = `<div class="sub-panel stat">${rows.map((r) => `<div>${r}</div>`).join('')}</div>`;
  });
  bindCostCard();
  $('#save').onclick = (e) => act1(e.target, async () => {
    settingsCache = await api('/api/settings', { method: 'PUT', body: {
      interval_minutes: $('#interval').value,
      page_rules: $('#rules').value,
      censor_words: $('#censorWords').value,
      smart_routing: $('#smart').checked ? '1' : '0',
      template_published: $('#tpub').value,
      template_deleted: $('#tdel').value,
      presets: [...document.querySelectorAll('#presets .preset')].map((el) => ({
        id: el.dataset.id, name: $('.p-name', el).value.trim(), action: $('.p-action', el).value,
        trigger: $('.p-trigger', el).value.trim(), text: $('.p-text', el).value,
      })),
    } });
    toast('Zapisano');
  });
  $('#saveCensor').onclick = (e) => act1(e.target, async () => {
    settingsCache = await api('/api/settings', { method: 'PUT', body: { censor_words: $('#censorWords').value } });
    toast('Zapisano');
  });
  $('#tsend').onclick = (e) => act1(e.target, async () => {
    const files = [...$('#tfiles').files];
    const images = await Promise.all(files.map((f) => new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok({ mime: f.type, data: String(r.result).split(',')[1] });
      r.onerror = bad;
      r.readAsDataURL(f);
    })));
    await api('/api/test-message', { body: { text: $('#ttext').value, images } });
    $('#ttext').value = ''; $('#tfiles').value = '';
    toast('Dodano – zobacz w „Do decyzji”');
    refreshStatus();
  });
  $('#seed').onclick = (e) => act1(e.target, async () => {
    await api('/api/demo-seed', { body: {} });
    toast('Dodano przykładowe wiadomości');
    refreshStatus();
  });
}

// Upuszczony obok karty plik nie może otworzyć się w miejscu panelu.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

// ---------- Automatyczne odświeżanie ----------
async function tick() {
  try {
    await refreshStatus();
    if (isInboxTab()) render();
    // Nowe ogłoszenie ze strony pokazuje się samo, chyba że właśnie coś edytujesz, odrzucasz albo wybrano „Oryginał” (odświeżenie by to cofnęło)
    if (tab === 'jobs' && jobsStatus === 'pending' && status.counts.jobs != null && !main.querySelector('.job-slot > *, .job button:disabled, .job [data-v="orig"].on')
      && status.counts.jobs !== main.querySelectorAll('.job').length && !main.querySelector('.spinner')) renderJobs();
  } catch { /* chwilowy brak połączenia */ }
}

(async () => {
  await refreshStatus().catch(() => {});
  // Szablony muszą być znane przed pierwszym narysowaniem kart.
  settingsCache = await api('/api/settings').catch(() => null);
  render();
  setInterval(tick, 8000);
})();


// ---------- Praca: ogłoszenia z formularza na spottedkoszalin.pl ----------
let jobsStatus = 'pending';
const JOB_TABS = [['pending', '⏳ Czekające'], ['approved', '✅ Opublikowane'], ['expired', '⌛ Wygasłe'], ['rejected', '⛔ Odrzucone'], ['withdrawn', '🗑 Zdjęte']];
const JOB_REJECT = [
  'Ogłoszenie nie spełnia zasad strony.',
  'Brakuje konkretów – podaj stanowisko, stawkę albo zakres obowiązków.',
  'Ogłoszenie wygląda na podejrzane (np. praca bez danych pracodawcy, „łatwy zarobek”).',
  'To ogłoszenie już jest na stronie (duplikat).',
  'To nie jest oferta pracy, tylko reklama lub sprzedaż.',
];
const fmtDate = (iso) => iso ? new Date(iso).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const nl = (t) => esc(t || '').replace(/\n/g, '<br>');

async function renderJobs() {
  main.innerHTML = '<div class="empty"><span class="spinner"></span> Ładuję ogłoszenia ze strony…</div>';
  const asked = jobsStatus;
  let data;
  try {
    data = await api(`/api/jobs?status=${asked}`);
  } catch (err) {
    if (tab === 'jobs') main.innerHTML = `<div class="card"><b>Nie mogę pobrać ogłoszeń ze strony.</b><p class="error-text">${esc(err.message)}</p>
      <div class="actions"><button class="btn" data-ja="reload">Spróbuj jeszcze raz</button></div></div>`;
    main.onclick = (e) => { if (tab === 'jobs' && e.target.closest('[data-ja="reload"]')) renderJobs(); };
    return;
  }
  if (tab !== 'jobs' || asked !== jobsStatus) return;   // w tym czasie wybrano inną zakładkę
  const c = data.counts || {};
  const head = `<div class="job-subtabs">${JOB_TABS.map(([k, l]) => `<button class="chip-btn${k === jobsStatus ? ' on' : ''}" data-jt="${k}">${l}${c[k] ? ` <b>${c[k]}</b>` : ''}</button>`).join('')}</div>`;
  const empty = { pending: 'Brak ogłoszeń do sprawdzenia 🎉', approved: 'Nic nie jest teraz opublikowane.', expired: 'Brak wygasłych ogłoszeń.', rejected: 'Brak odrzuconych.', withdrawn: 'Brak zdjętych ogłoszeń.' }[jobsStatus];
  main.innerHTML = head + (data.items.length ? data.items.map(jobCard).join('') : `<div class="empty">${empty}</div>`);
  const el = $('[data-count="jobs"]'); if (el) el.textContent = c.pending || '';

  // Wersje treści: orig = od autora, ai = poprawiona, cur = to, co jest zapisane na stronie, gdy różni się od obu
  const state = new Map(data.items.map((j) => {
    const cur = jobTexts(j);
    const orig = j.original && Object.keys(j.original).length ? jobTexts(j.original) : cur;
    return [String(j.id), { job: j, texts: { orig, cur, ai: null }, pick: sameTexts(orig, cur) ? 'orig' : 'cur', note: '', busy: null }];
  }));
  const cardOf = (id) => main.querySelector(`[data-job="${Number(id)}"]`);
  const paint = (id) => {
    const s = state.get(id); const card = cardOf(id);
    if (!card) return;
    $('.job-texts', card).innerHTML = jobTextsHtml(s.job, s.texts[s.pick]);
    $('.job-title', card).textContent = s.texts[s.pick].title || '';
    $('.job-ver', card).innerHTML = jobSlider(s);
  };
  const loadAi = (id) => {
    const s = state.get(id);
    if (s.texts.ai) return Promise.resolve(true);
    s.busy ??= (async () => {
      s.note = '⏳ AI poprawia treść…'; paint(id);
      try {
        const v = await api(`/api/jobs/${id}/versions`, { body: {} });
        s.texts.orig = jobTexts(v.source); s.texts.ai = jobTexts(v.improved); s.note = v.note || '';
        if (s.pick === 'cur' && sameTexts(s.texts.cur, s.texts.ai)) s.pick = 'ai';
        return true;
      } catch (err) { s.note = `AI nie poprawiło treści: ${err.message}`; return false; } finally { s.busy = null; }
    })();
    return s.busy;
  };
  const setVersion = async (id, pick) => {
    const s = state.get(id);
    s.want = pick;
    if (pick === 'ai' && !(await loadAi(id))) { paint(id); return; }
    if (s.want === pick) s.pick = pick;
    paint(id);
  };
  // Nowe ogłoszenia od razu dostają wersję poprawioną i neutralną płciowo, po kolei
  if (jobsStatus === 'pending' && status.ai !== false) (async () => {
    for (const [id, s] of state) {
      if (tab !== 'jobs' || !cardOf(id)) return;
      if (s.pick === 'orig' && !s.want) await setVersion(id, 'ai');
    }
  })();

  main.oninput = (e) => {
    const r = tab === 'jobs' && e.target.closest('.job-range');
    if (r) setVersion(r.closest('[data-job]').dataset.job, r.dataset.keys.split(',')[Number(r.value) - 1]);
  };
  main.onclick = async (e) => {
    if (tab !== 'jobs') return;
    const t = e.target.closest('[data-jt]');
    if (t) { jobsStatus = t.dataset.jt; return renderJobs(); }
    const a = e.target.closest('[data-ja]');
    if (!a) return;
    const card = a.closest('[data-job]');
    const id = card.dataset.job;
    const s = state.get(id);
    const job = s.job;
    const slot = $('.job-slot', card);
    const act = a.dataset.ja;
    if (act === 'ver') return setVersion(id, a.dataset.v);
    if (act === 'reject-open') {
      slot.innerHTML = `<div class="sub-panel"><div class="label"><span>Powód odrzucenia – trafi w mailu do autora</span></div>
        <div class="qr-row">${JOB_REJECT.map((r, i) => `<button class="chip-btn" data-ja="reason" data-i="${i}">${esc(r)}</button>`).join('')}</div>
        <textarea class="msg" rows="2" placeholder="Albo wpisz własny powód…"></textarea>
        <label class="stat"><input type="checkbox" class="notify" checked> wyślij autorowi maila</label>
        <div class="row"><button class="btn danger grow" data-ja="reject-go">⛔ Odrzuć ogłoszenie</button><button class="btn" data-ja="cancel">Anuluj</button></div></div>`;
      return;
    }
    if (act === 'reason') { $('.msg', card).value = JOB_REJECT[Number(a.dataset.i)]; return; }
    if (act === 'cancel') { slot.innerHTML = ''; return; }
    if (act === 'edit-open') { slot.innerHTML = jobEditForm({ ...job, ...Object.fromEntries(JOB_TEXTS.map((k) => [k, s.texts[s.pick][k] ?? job[k]])) }); slot.scrollIntoView({ block: 'nearest' }); return; }
    const run = (fn, msg) => act1(a, async () => { await fn(); toast(msg); await refreshStatus().catch(() => {}); if (tab === 'jobs') renderJobs(); });
    // Zapisuje na stronie wersję wybraną suwakiem, jeśli jest tam inna
    const savePicked = async () => {
      const chosen = s.texts[s.pick];
      if (sameTexts(chosen, s.texts.cur)) return;
      await api(`/api/jobs/${id}`, { method: 'PATCH', body: { ...Object.fromEntries(Object.keys({ ...s.texts.cur, ...chosen }).map((k) => [k, chosen[k] ?? null])), version: job.version } });
      s.texts.cur = chosen;
    };
    if (act === 'approve') {
      if (s.busy) { toast('AI jeszcze poprawia treść. Poczekaj chwilę albo wybierz „Oryginał”.'); if (s.want === 'ai') return; }
      if ($('.job-edit', card) && !confirm('Masz otwartą edycję bez zapisania. Opublikować bez tych zmian?')) return;
      return run(async () => { await savePicked(); await api(`/api/jobs/${id}/approve`, { body: { days: Number($('.days', card)?.value || job.duration_days), version: job.version } }); }, job.live_url ? '✅ Poprawki są na stronie, autor dostał maila' : '✅ Opublikowano, autor dostał maila');
    }
    if (act === 'use-ver') return run(savePicked, '💾 Ta wersja jest już na stronie');
    // Strona obiecuje autorowi, że powód odrzucenia przyjdzie mailem
    if (act === 'reject-go' && $('.notify', card).checked && !$('.msg', card).value.trim()) { toast('Wpisz albo wybierz powód – autor dostanie go w mailu.'); $('.msg', card).focus(); return; }
    if (act === 'reject-go') return run(() => api(`/api/jobs/${id}/reject`, { body: { reason: $('.msg', card).value, notify: $('.notify', card).checked, version: job.version } }), '⛔ Odrzucono');
    if (act === 'extend') return run(() => api(`/api/jobs/${id}/extend`, { body: { days: Number(a.dataset.days || 7) } }), `➕ Przedłużono o ${a.dataset.days || 7} dni`);
    if (act === 'unpublish') {
      if (!confirm('Zdjąć ogłoszenie ze strony? Będzie można je przywrócić.')) return;
      return run(() => api(`/api/jobs/${id}/unpublish`, { body: {} }), '👁 Zdjęto ze strony');
    }
    if (act === 'delete') {
      if (!confirm(job.live_url ? `Usunąć poprawki do „${job.title}”? Ogłoszenie na stronie zostanie bez zmian, a autor nie dostanie maila.` : `Usunąć na stałe „${job.title}”? Zniknie razem z danymi i zdjęciami. Tego nie da się cofnąć.`)) return;
      return run(() => api(`/api/jobs/${id}`, { method: 'DELETE' }), '🗑 Usunięto na stałe');
    }
    if (act === 'save') {
      const f = {};
      const det = {};
      card.querySelectorAll('[data-f]').forEach((i) => { f[i.dataset.f] = i.type === 'checkbox' ? i.checked : (i.value.trim() === '' ? null : i.value.trim()); });
      card.querySelectorAll('[data-d]').forEach((i) => { if (i.value.trim()) det[i.dataset.d] = i.value.trim(); });
      card.querySelectorAll('[data-m]:checked').forEach((i) => { (det[i.dataset.m] ??= []).push(i.value); });
      const contract = [...card.querySelectorAll('[data-c]:checked')].map((i) => i.value);
      if (job.options) { f.details = Object.keys(det).length ? det : null; f.contract = contract.join(', ') || null; f.rate_unit ??= 'hour'; }
      return run(() => api(`/api/jobs/${id}`, { method: 'PATCH', body: { ...f, version: job.version } }), '💾 Zapisano zmiany');
    }
  };
}

const JOB_TEXTS = ['title', 'description', 'duties', 'requirements', 'benefits', 'company_bio', 'experience'];
const jobTexts = (o) => Object.fromEntries(JOB_TEXTS.map((k) => [k, String(o?.[k] ?? '').replace(/\r\n/g, '\n').trim()]).filter(([, v]) => v));
const sameTexts = (a, b) => JSON.stringify(jobTexts(a)) === JSON.stringify(jobTexts(b));

function jobTextsHtml(j, t) {
  const offer = j.type === 'offer';
  return [[offer ? 'Opis' : 'O sobie', 'description'], ['Zakres obowiązków', 'duties'], ['Wymagania', 'requirements'], ['Oferujemy', 'benefits'], ['Doświadczenie', 'experience'], ['O firmie', 'company_bio']]
    .filter(([, k]) => t[k]).map(([l, k]) => `<div class="label"><span>${l}</span></div><div class="original">${esc(t[k])}</div>`).join('');
}

function jobSlider(s) {
  const vers = [['orig', 'Oryginał']];
  if (!sameTexts(s.texts.cur, s.texts.orig) && !(s.texts.ai && sameTexts(s.texts.cur, s.texts.ai))) vers.push(['cur', 'Zapisany na stronie']);
  vers.push(['ai', 'Poprawiony przez AI']);
  const at = Math.max(0, vers.findIndex(([k]) => k === s.pick));
  const live = s.job.status === 'approved' && !sameTexts(s.texts[s.pick], s.texts.cur);
  return `<div class="ver ver-job" style="--n:${vers.length}">
      <input type="range" class="ver-range job-range" min="1" max="${vers.length}" step="1" value="${at + 1}" data-keys="${vers.map(([k]) => k).join(',')}" aria-label="Wersja treści" aria-valuetext="${vers[at][1]}">
      <div class="ver-names">${vers.map(([k, n], i) => `<button type="button" data-ja="ver" data-v="${k}" class="${i === at ? 'on' : ''}">${n}</button>`).join('')}</div>
      ${s.note && (s.busy || s.pick === 'ai' || !s.texts.ai) ? `<div class="ver-note">${esc(s.note)}</div>` : ''}
      ${live ? '<div class="actions"><button class="btn primary" data-ja="use-ver">💾 Pokaż tę wersję na stronie</button></div>' : ''}
    </div>`;
}

// Co autor zmienił od ostatniej decyzji. Bez różnic (np. poprawka przed pierwszym sprawdzeniem) nic nie pokazujemy
function jobChanges(j, web) {
  const waiting = j.status === 'pending';
  const rows = (j.changes || []).map(([name, was, now]) => `<div class="job-diff"><b>${esc(name)}</b><del>${was ? nl(was) : 'puste'}</del><ins>${now ? nl(now) : 'puste'}</ins></div>`).join('');
  const why = waiting && j.reject_reason ? `<div class="stat">Poprzedni powód odrzucenia: ${esc(j.reject_reason)}</div>` : '';
  const live = web(j.live_url) ? `<div class="stat">Na stronie jest teraz <a href="${web(j.live_url)}" target="_blank" rel="noopener">poprzednia wersja ↗</a> i zostanie, dopóki nie zatwierdzisz tej.</div>` : '';
  if (!rows && !why && !live) return '';
  return `<div class="sub-panel job-changes">${rows ? `<div class="label"><span>Co się zmieniło</span></div>${rows}` : ''}${why}${live}</div>`;
}

function jobCard(j) {
  const offer = j.type === 'offer';
  const d = j.details || {};
  const list = (v) => (Array.isArray(v) ? v.join(', ') : v);
  const facts = [['Wymiar', j.work_time], ['Umowa', j.contract], ['Od kiedy', d.start], ['Godziny', d.hours], ['Grafik', list(d.schedule)], ['Sposób pracy', d.place], ['Doświadczenie', d.exp], ['Potrzebne', list(d.extras)],
    ['Zapraszamy też', list(d.welcome)], ['Dostępność', j.availability], ['Prawo jazdy', j.driving_license]].filter(([, v]) => v);
  const expired = j.is_expired || j.status === 'expired';
  const del = j.options ? `<button class="btn danger" data-ja="delete">🗑 ${j.live_url ? 'Usuń poprawki' : 'Usuń na stałe'}</button>` : '';
  let actions = '';
  if (j.status === 'pending' || j.status === 'rejected' || j.status === 'withdrawn') {
    // poprawka ogłoszenia, które jest na stronie, nie zmienia jego terminu
    actions = `${j.live_url ? '' : `<select class="days" title="Czas widoczności">${[7, 14, 30].map((n) => `<option value="${n}"${n === j.duration_days ? ' selected' : ''}>${n} dni${n === j.duration_days ? ' (wybór autora)' : ''}</option>`).join('')}</select>`}
      <button class="btn primary" data-ja="approve">✅ ${j.live_url ? 'Zatwierdź poprawki' : 'Zatwierdź i opublikuj'}</button>
      <button class="btn" data-ja="edit-open">✏️ Edytuj</button>
      ${j.status === 'pending' ? '<button class="btn danger" data-ja="reject-open">⛔ Odrzuć</button>' : ''}${del}`;
  } else if (j.status === 'approved' && !expired) {
    actions = `<a class="btn" href="${/^https?:\/\//.test(j.url || '') ? esc(j.url) : '#'}" target="_blank" rel="noopener">👁 Zobacz na stronie ↗</a>
      <button class="btn" data-ja="extend" data-days="7">➕ Przedłuż o 7 dni</button>
      <button class="btn" data-ja="edit-open">✏️ Edytuj</button>
      <button class="btn" data-ja="unpublish">Zdejmij ze strony</button>${del}`;
  } else {
    actions = `<button class="btn primary" data-ja="extend" data-days="7">↩︎ Przywróć na 7 dni</button>
      <button class="btn" data-ja="extend" data-days="14">na 14 dni</button><button class="btn" data-ja="extend" data-days="30">na 30 dni</button>
      <button class="btn" data-ja="edit-open">✏️ Edytuj</button>${del}`;
  }
  const when = j.status === 'pending' ? (j.is_edit ? `poprawione ${fmtDate(j.edited_at)}` : `wysłane ${fmtDate(j.created_at)}`)
    : j.status === 'approved' ? `opublikowane ${fmtDate(j.published_at)} · ${expired ? '<b>wygasło</b>' : `ważne do <b>${fmtDate(j.expires_at)}</b>`}`
    : j.status === 'expired' ? `wygasło ${fmtDate(j.expires_at)}` : `${esc(j.status_label)}`;
  const web = (u) => (/^https:\/\//.test(u || '') || /^http:\/\/127\.0\.0\.1[:/]/.test(u || '') ? esc(u) : '');
  const cur = jobTexts(j);
  const orig = j.original && Object.keys(j.original).length ? jobTexts(j.original) : cur;
  const first = { job: j, texts: { orig, cur, ai: null }, pick: sameTexts(orig, cur) ? 'orig' : 'cur', note: '', busy: null };
  return `<div class="card job" data-job="${Number(j.id) || 0}">
    <div class="meta"><span class="badge ${offer ? 'v-commercial' : 'v-conversation'}">${offer ? '💼 Dam pracę' : '🙋 Szukam pracy'}</span>${j.industry ? `<span class="chip">${esc(j.industry)}</span>` : ''}${j.source ? `<span class="chip">${j.source === 'facebook' ? 'z posta' : 'z formularza'}</span>` : ''}${j.is_edit && j.status === 'pending' ? '<span class="badge job-edited">✏️ Poprawione przez autora</span>' : ''}<span>${when}</span></div>
    ${jobChanges(j, web)}
    <div class="job-head">${web(j.logo_url) ? `<img src="${web(j.logo_url)}" alt="Logo" class="job-logo">` : ''}
      <div><div class="job-title">${esc(j.title)}</div><div class="stat">${esc([offer ? (j.company_name || j.person_name) : j.person_name, j.location].filter(Boolean).join(' · '))}</div></div></div>
    <div class="job-facts-p"><span>💰 <b>${esc(j.rate_label)}</b></span>${facts.map(([l, v]) => `<span>${l}: <b>${esc(v)}</b></span>`).join('')}</div>
    <div class="job-ver">${jobSlider(first)}</div>
    <div class="job-texts">${jobTextsHtml(j, first.texts[first.pick])}</div>
    ${web(j.image_url) ? `<a href="${web(j.image_url)}" target="_blank" rel="noopener" class="job-image"><img src="${web(j.image_url)}" alt="Grafika do ogłoszenia" loading="lazy"></a>` : ''}
    <div class="job-contact-p">${j.phone ? `📞 ${esc(j.phone)}` : ''}${j.contact_email ? `${j.phone ? ' · ' : ''}✉️ ${esc(j.contact_email)}` : ''}${!j.phone && !j.contact_email ? (j.fb_url ? 'Kontakt przez post na Facebooku' : j.source === 'form' ? '<span class="error-text">brak kontaktu!</span>' : '') : ''}
      ${j.source === 'facebook' ? '' : `<span class="stat">· e-mail autora: ${esc(j.notify_email)}</span>`}</div>
    ${j.reject_reason && j.status === 'rejected' ? `<div class="notice">Powód odrzucenia: ${esc(j.reject_reason)}</div>` : ''}
    <div class="actions">${actions}</div>
    <div class="job-slot"></div>
  </div>`;
}

function jobEditForm(j) {
  const offer = j.type === 'offer';
  const o = j.options;
  const d = j.details || {};
  const inp = (f, label, v, t = 'text') => `<label class="jf"><span>${label}</span><input type="${t}" ${t === 'number' ? 'step="0.01" min="0"' : ''} data-f="${f}" value="${esc(v ?? '')}"></label>`;
  const ta = (f, label, v, rows = 3) => `<label class="jf"><span>${label}</span><textarea data-f="${f}" rows="${rows}">${esc(v ?? '')}</textarea></label>`;
  // lista z formularza na stronie; wartość spoza listy też zostaje do wyboru
  const sel = (attr, label, v, opts) => {
    const all = Array.isArray(opts) ? opts.map((x) => [x, x]) : Object.entries(opts);
    if (v && !all.some(([k]) => k === v)) all.unshift([v, v]);
    return `<label class="jf"><span>${label}</span><select ${attr}><option value="">—</option>${all.map(([k, n]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  };
  const checks = (attr, label, on, opts) => `<div class="jf"><span>${label}</span><div class="jf-checks">${opts.map((x) => `<label><input type="checkbox" ${attr} value="${esc(x)}"${on.includes(x) ? ' checked' : ''}> ${esc(x)}</label>`).join('')}</div></div>`;
  return `<div class="sub-panel job-edit">
    ${inp('title', offer ? 'Stanowisko' : 'Jakiej pracy szuka', j.title)}
    <div class="jf-row">${o ? sel('data-f="industry"', 'Branża', j.industry, o.industry) + inp('location', 'Miejsce', j.location) : inp('industry', 'Branża', j.industry) + inp('location', 'Miejsce', j.location)}</div>
    <div class="jf-row">${inp('rate_min', 'Stawka od', j.rate_min, 'number')}${inp('rate_max', 'Stawka do', j.rate_max, 'number')}</div>
    ${o ? `<div class="jf-row">${sel('data-f="rate_unit"', 'Za co', j.rate_unit || 'hour', o.rate_unit)}${sel('data-f="rate_tax"', 'Brutto czy na rękę', j.rate_tax, o.rate_tax)}</div>` : ''}
    <label class="jf jf-chk"><input type="checkbox" data-f="rate_negotiable"${j.rate_negotiable ? ' checked' : ''}> stawka do uzgodnienia</label>
    ${ta('description', offer ? 'Opis' : 'O sobie', j.description, 6)}
    ${offer ? `${o ? ta('duties', 'Zakres obowiązków', j.duties) : ''}${ta('requirements', 'Wymagania', j.requirements)}${ta('benefits', 'Oferujemy', j.benefits)}` : ta('experience', 'Doświadczenie', j.experience)}
    ${o ? `<div class="jf-row">${sel('data-f="work_time"', 'Wymiar', j.work_time, o.work_time)}${sel('data-d="place"', 'Sposób pracy', d.place, o.place)}</div>
      ${checks('data-c', 'Umowa', String(j.contract || '').split(', '), o.contract)}
      ${checks('data-m="schedule"', 'Grafik', d.schedule || [], o.schedule)}
      <div class="jf-row"><label class="jf"><span>Od kiedy</span><input type="text" maxlength="80" data-d="start" value="${esc(d.start ?? '')}"></label>${offer ? `<label class="jf"><span>Godziny</span><input type="text" maxlength="80" data-d="hours" value="${esc(d.hours ?? '')}"></label>` : ''}</div>
      ${offer ? `${sel('data-d="exp"', 'Doświadczenie', d.exp, o.exp)}${checks('data-m="extras"', 'Potrzebne', d.extras || [], o.extras)}${checks('data-m="welcome"', 'Zapraszamy też', d.welcome || [], o.welcome)}` : ''}`
      : `<div class="jf-row">${inp('work_time', 'Wymiar', j.work_time)}${inp('contract', 'Umowa', j.contract)}</div>`}
    ${offer ? `${inp('company_name', 'Nazwa firmy', j.company_name)}${j.person_name ? inp('person_name', 'Imię (ogłoszenie prywatne)', j.person_name) : ''}${ta('company_bio', 'O firmie', j.company_bio)}`
      : `${inp('person_name', 'Imię', j.person_name)}<div class="jf-row">${inp('availability', 'Dostępność', j.availability)}${inp('driving_license', 'Prawo jazdy', j.driving_license)}</div>`}
    ${j.logo_url ? '<label class="jf jf-chk"><input type="checkbox" data-f="remove_logo"> usuń logo</label>' : ''}
    ${j.image_url ? '<label class="jf jf-chk"><input type="checkbox" data-f="remove_image"> usuń grafikę</label>' : ''}
    <div class="jf-row">${inp('phone', 'Telefon (widoczny)', j.phone)}${inp('contact_email', 'E-mail (widoczny)', j.contact_email, 'email')}</div>
    <div class="row"><button class="btn primary grow" data-ja="save">💾 Zapisz zmiany</button><button class="btn" data-ja="cancel">Anuluj</button></div>
  </div>`;
}

// ---------- Bezpieczeństwo: passkey i kody z aplikacji „Hasła” ----------
function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Urządzenie';
}
function recoveryBox(codes) {
  return `<div class="sec-recovery">
    <b>🧾 Kody awaryjne – zapisz je teraz (np. w notatce w „Hasłach” albo na kartce).</b>
    <div class="stat">Każdy działa jeden raz, gdy nie masz telefonu. Więcej ich nie zobaczysz.</div>
    <pre>${codes.map(esc).join('\n')}</pre>
    <div class="actions"><button class="btn" data-sec="copy-recovery">📋 Skopiuj kody</button></div>
  </div>`;
}
async function loadSecurity(extraHtml = '') {
  const box = $('#secBody');
  if (!box) return;
  let s;
  try { s = await api('/api/security'); } catch (err) { box.innerHTML = `<div class="error-text">${esc(err.message)}</div>`; return; }
  const pkOk = window.passkey?.supported();
  box.innerHTML = `
    ${extraHtml}
    ${s.totp ? `<div class="label">Aktualny kod z aplikacji „Hasła” – potrzebny do zmian poniżej</div>
      <input id="secCode" class="sec-code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" maxlength="9">` : `<div class="label">Hasło do panelu – potrzebne do zmian poniżej</div>
      <input id="secPass" type="password" autocomplete="current-password" style="max-width:260px">`}
    <h3 class="sec-h">🔑 Passkey (Face ID / Touch ID)</h3>
    ${s.passkeys.length ? `<div class="sec-list">${s.passkeys.map((p) => `<div class="sec-item">
        <span><b>${esc(p.name)}</b><br><span class="stat">dodany ${fmt(p.created)}${p.lastUsed ? ` · ostatnio ${fmt(p.lastUsed)}` : ''}</span></span>
        <button class="btn" data-sec="pk-delete" data-id="${esc(p.id)}">Usuń</button></div>`).join('')}</div>`
      : '<div class="stat">Brak. Dodaj passkey, a zalogujesz się samym Face ID – bez wpisywania hasła.</div>'}
    ${pkOk ? `<div class="actions"><input id="pkName" type="text" value="${esc(deviceName())}" placeholder="Nazwa, np. iPhone" style="max-width:180px"><button class="btn" data-sec="pk-add">➕ Dodaj passkey na tym urządzeniu</button></div>`
      : '<div class="stat">Ta przeglądarka nie obsługuje passkeyów.</div>'}
    <h3 class="sec-h">🔢 Kody z aplikacji „Hasła”</h3>
    ${s.totp ? `<div class="stat">Włączone ✅ · po haśle panel prosi o 6-cyfrowy kod. Kodów awaryjnych zostało: <b>${s.recoveryLeft}</b></div>
      <div class="actions"><button class="btn" data-sec="recovery">Nowe kody awaryjne</button><button class="btn danger" data-sec="totp-off">Wyłącz kody</button></div>`
      : `<div class="stat">Wyłączone. Po włączeniu samo hasło nie wystarczy – trzeba też kodu z iPhone'a.</div>
      <div class="actions"><button class="btn" data-sec="totp-setup">Włącz kody</button></div><div id="totpSetup"></div>`}
    ${!s.totp && !s.passkeys.length ? '<div class="stat sec-warn">⚠️ Teraz do panelu wpuszcza samo hasło.</div>' : ''}`;
}
const secProof = () => ({ code: $('#secCode')?.value.trim() || '', password: $('#secPass')?.value || '' });
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-sec]');
  if (!b) return;
  const act = b.dataset.sec;
  if (act === 'copy-recovery') {
    await navigator.clipboard.writeText(b.closest('.sec-recovery').querySelector('pre').textContent);
    toast('📋 Skopiowano kody awaryjne');
    return;
  }
  await act1(b, async () => {
    if (act === 'pk-add') {
      const name = $('#pkName')?.value.trim() || deviceName();
      const o = await api('/api/security/passkey/options', { body: secProof() });
      const response = await window.passkey.create(o.options);
      await api('/api/security/passkey', { body: { response, challengeId: o.challengeId, name } });
      toast('🔑 Passkey dodany – inne urządzenia zostały wylogowane');
      await loadSecurity();
    } else if (act === 'pk-delete') {
      if (!confirm('Usunąć ten passkey? Na tym urządzeniu nie zalogujesz się już nim.')) return;
      await api(`/api/security/passkey/${encodeURIComponent(b.dataset.id)}/delete`, { body: secProof() });
      toast('Usunięto passkey');
      await loadSecurity();
    } else if (act === 'totp-setup') {
      const t = await api('/api/security/totp/setup', { body: secProof() });
      const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
      $('#totpSetup').innerHTML = `<div class="sec-setup">
        <div class="stat"><b>1.</b> ${isApple ? 'Na tym urządzeniu kliknij przycisk – otworzy się aplikacja „Hasła”. Wybierz w niej wpis panelu (albo utwórz nowy).' : 'Zeskanuj kod aparatem iPhone’a – zaproponuje dodanie kodu do aplikacji „Hasła”.'}</div>
        ${isApple ? `<div class="actions"><a class="btn" href="${esc(t.uri)}">📲 Dodaj do aplikacji „Hasła”</a></div>` : ''}
        <img src="${t.qr}" alt="Kod QR do aplikacji z kodami" class="sec-qr">
        <div class="stat">Albo wpisz klucz ręcznie: <code>${esc(t.secret)}</code></div>
        <div class="stat" style="margin-top:10px"><b>2.</b> Wpisz kod, który pokazuje aplikacja:</div>
        <div class="actions"><input id="totpFirst" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" maxlength="6" style="max-width:140px"><button class="btn primary" data-sec="totp-confirm">Potwierdź i włącz</button></div>
      </div>`;
      b.style.display = 'none';
    } else if (act === 'totp-confirm') {
      const r = await api('/api/security/totp/enable', { body: { code: $('#totpFirst').value } });
      toast('✅ Kody włączone – inne urządzenia zostały wylogowane');
      await loadSecurity(recoveryBox(r.recoveryCodes));
    } else if (act === 'recovery') {
      if (!confirm('Utworzyć nowe kody awaryjne? Stare przestaną działać.')) return;
      const r = await api('/api/security/recovery', { body: secProof() });
      await loadSecurity(recoveryBox(r.recoveryCodes));
    } else if (act === 'totp-off') {
      if (!confirm('Wyłączyć kody z aplikacji? Kody awaryjne też przestaną działać.')) return;
      await api('/api/security/totp/disable', { body: secProof() });
      toast('Kody wyłączone');
      await loadSecurity();
    }
  });
});
