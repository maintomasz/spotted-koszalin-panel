// Passkey (WebAuthn) w przeglądarce: zamiana opcji z serwera (JSON) na wywołania navigator.credentials i z powrotem.
(() => {
  const b64uToBuf = (s) => {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer;
  };
  const bufToB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const PKC = window.PublicKeyCredential;

  function creationOptions(o) {
    if (PKC?.parseCreationOptionsFromJSON) return PKC.parseCreationOptionsFromJSON(o);
    return {
      ...o,
      challenge: b64uToBuf(o.challenge),
      user: { ...o.user, id: b64uToBuf(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64uToBuf(c.id) })),
    };
  }
  function requestOptions(o) {
    if (PKC?.parseRequestOptionsFromJSON) return PKC.parseRequestOptionsFromJSON(o);
    return { ...o, challenge: b64uToBuf(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b64uToBuf(c.id) })) };
  }
  function toJSON(cred) {
    try { if (typeof cred.toJSON === 'function') return cred.toJSON(); } catch { /* starsze Safari */ }
    const r = cred.response;
    const response = { clientDataJSON: bufToB64u(r.clientDataJSON) };
    if (r.attestationObject) {
      response.attestationObject = bufToB64u(r.attestationObject);
      response.transports = r.getTransports?.() || [];
    } else {
      response.authenticatorData = bufToB64u(r.authenticatorData);
      response.signature = bufToB64u(r.signature);
      if (r.userHandle) response.userHandle = bufToB64u(r.userHandle);
    }
    return {
      id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type, response,
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
    };
  }
  function friendly(err) {
    if (err?.name === 'NotAllowedError') return 'Anulowano albo minął czas na potwierdzenie.';
    if (err?.name === 'InvalidStateError') return 'Ten passkey jest już dodany na tym urządzeniu.';
    if (err?.name === 'SecurityError') return 'Passkey działa tylko na prawdziwym adresie panelu (https).';
    return err?.message || 'Coś poszło nie tak.';
  }

  window.passkey = {
    supported: () => Boolean(PKC && navigator.credentials),
    async create(options) {
      try { return toJSON(await navigator.credentials.create({ publicKey: creationOptions(options) })); } catch (e) { throw new Error(friendly(e)); }
    },
    async get(options) {
      try { return toJSON(await navigator.credentials.get({ publicKey: requestOptions(options) })); } catch (e) { throw new Error(friendly(e)); }
    },
  };
})();
