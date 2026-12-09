// Strona logowania: przycisk „Zaloguj passkeyem”.
(() => {
  const btn = document.getElementById('passkeyBtn');
  const err = document.getElementById('err');
  const show = (msg) => { err.textContent = msg; err.style.display = 'block'; };
  if (!btn) return;
  if (!window.passkey?.supported()) { btn.disabled = true; btn.textContent = 'Ta przeglądarka nie obsługuje passkeyów'; return; }
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    err.style.display = 'none';
    try {
      const o = await fetch('/login/passkey/options', { method: 'POST' });
      const od = await o.json();
      if (!o.ok) throw new Error(od.error || 'Błąd serwera');
      const response = await window.passkey.get(od.options);
      const r = await fetch('/login/passkey', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response, challengeId: od.challengeId }),
      });
      const rd = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(rd.error || 'Nie udało się zalogować');
      location.href = '/';
    } catch (e) {
      show(e.message);
      btn.disabled = false;
    }
  });
})();

// Kod awaryjny ma litery – przełączamy klawiaturę z numerycznej na zwykłą.
document.getElementById('useRecovery')?.addEventListener('click', (e) => {
  e.preventDefault();
  const i = document.querySelector('input[name="code"]');
  i.inputMode = 'text';
  i.autocomplete = 'off';
  i.placeholder = 'abcd-efgh';
  i.value = '';
  i.blur(); i.focus();
});
