/* The3dig ERP — controle de acesso por senha (client-side) */
(function () {
  'use strict';

  const HASH_KEY = 'the3dig.auth.hash';
  const SESSION_KEY = 'the3dig.auth.session';
  const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
  // Senha padrão inicial: "the3dig" (troque em Configurações → Segurança).
  const DEFAULT_HASH = 'sha256:36e64e55ddf642e2fbd4ef880f1c86723c7de2ae1e64fb21c6797339e8368ad4';

  function readLocal(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }

  function writeLocal(key, value) {
    try {
      if (value == null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (error) { /* armazenamento indisponível */ }
  }

  function sha256Hex(value) {
    if (!(window.crypto && window.crypto.subtle && window.TextEncoder)) {
      return Promise.resolve(null);
    }
    return window.crypto.subtle
      .digest('SHA-256', new TextEncoder().encode(value))
      .then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join(''))
      .catch(() => null);
  }

  function fallbackHex(value) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < value.length; i += 1) {
      const ch = value.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  function computeHash(value, scheme) {
    if (scheme === 'fnv') return Promise.resolve('fnv:' + fallbackHex(value));
    return sha256Hex(value).then((hex) => (
      hex ? 'sha256:' + hex : 'fnv:' + fallbackHex(value)
    ));
  }

  function storedHash() {
    return readLocal(HASH_KEY) || DEFAULT_HASH;
  }

  function hasSession() {
    const raw = readLocal(SESSION_KEY);
    if (!raw) return false;
    const until = Number(raw);
    if (!Number.isFinite(until) || until < Date.now()) {
      writeLocal(SESSION_KEY, null);
      return false;
    }
    writeLocal(SESSION_KEY, String(Date.now() + SESSION_MS));
    return true;
  }

  function startSession() {
    writeLocal(SESSION_KEY, String(Date.now() + SESSION_MS));
  }

  function verify(password) {
    const wanted = storedHash();
    const scheme = wanted.indexOf('fnv:') === 0 ? 'fnv' : 'sha256';
    return computeHash(String(password == null ? '' : password), scheme).then((got) => got === wanted);
  }

  function login(password) {
    return verify(password).then((ok) => {
      if (ok) startSession();
      return ok;
    });
  }

  function logout() {
    writeLocal(SESSION_KEY, null);
    window.location.reload();
  }

  function changePassword(current, next) {
    if (String(next || '').length < 4) {
      return Promise.resolve({ ok: false, error: 'A nova senha precisa ter pelo menos 4 caracteres.' });
    }
    return verify(current).then((ok) => {
      if (!ok) return { ok: false, error: 'Senha atual incorreta.' };
      return computeHash(String(next), 'sha256').then((hash) => {
        writeLocal(HASH_KEY, hash);
        startSession();
        return { ok: true };
      });
    });
  }

  function bindGate() {
    const gate = document.getElementById('authGate');
    const form = document.getElementById('authForm');
    const input = document.getElementById('authPassword');
    const errorBox = document.getElementById('authError');
    const logoutBtn = document.getElementById('logoutBtn');
    const changeBtn = document.getElementById('changePasswordBtn');

    if (logoutBtn) logoutBtn.addEventListener('click', logout);

    if (changeBtn) {
      changeBtn.addEventListener('click', () => {
        const current = document.getElementById('currentPassword');
        const next = document.getElementById('newPassword');
        changePassword(current ? current.value : '', next ? next.value : '').then((result) => {
          if (!result.ok) {
            if (window.ERP && window.ERP.Toast) window.ERP.Toast.warning('Senha não alterada', result.error);
            return;
          }
          if (current) current.value = '';
          if (next) next.value = '';
          if (window.ERP && window.ERP.Toast) window.ERP.Toast.success('Senha alterada', 'Use a nova senha no próximo acesso.');
        });
      });
    }

    if (!gate || !form || !input) return;

    if (hasSession()) {
      document.body.classList.remove('auth-pending');
      gate.hidden = true;
      return;
    }

    gate.hidden = false;
    document.body.classList.add('auth-pending');

    const showError = (message) => {
      if (!errorBox) return;
      errorBox.textContent = message;
      errorBox.hidden = !message;
    };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      showError('');
      const value = input.value;
      if (!value) {
        showError('Digite a senha de acesso.');
        input.focus();
        return;
      }
      login(value).then((ok) => {
        if (!ok) {
          showError('Senha incorreta. Tente novamente.');
          input.value = '';
          input.focus();
          return;
        }
        document.body.classList.remove('auth-pending');
        gate.hidden = true;
        input.value = '';
        if (window.ERP && window.ERP.Toast) window.ERP.Toast.success('Acesso liberado', 'Bem-vindo ao The3dig ERP.');
      });
    });

    input.focus();
  }

  window.ERP = window.ERP || {};
  window.ERP.Auth = {
    login,
    logout,
    verify,
    changePassword,
    isAuthenticated: hasSession
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindGate);
  } else {
    bindGate();
  }
})();
