/* The3dig ERP — login com Supabase Auth.
 * Quem protege os dados é o banco (RLS + public.erp_members); esta tela só
 * obtém a sessão do usuário e entrega o token para a sincronização. */
(function () {
  'use strict';

  const cfg = window.ERP_CONFIG || {};
  const LEGACY_KEYS = ['the3dig.auth.hash', 'the3dig.auth.session'];
  // Lido no carregamento: o roteador e o próprio Supabase limpam o # depois.
  const BOOT_HASH = String(window.location.hash || '');
  const NEEDS_PASSWORD = /type=(recovery|invite)/.test(BOOT_HASH);

  let client = null;
  let session = null;
  let readyResolve;
  const ready = new Promise((resolve) => { readyResolve = resolve; });

  function toast(kind, title, text) {
    if (window.ERP && window.ERP.Toast && typeof window.ERP.Toast[kind] === 'function') {
      window.ERP.Toast[kind](title, text);
    }
  }

  function getClient() {
    if (client) return client;
    if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
    if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) return null;
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'the3dig.auth.supabase'
      }
    });
    return client;
  }

  function translateError(error) {
    const msg = String((error && error.message) || error || '');
    if (/invalid login credentials/i.test(msg)) return 'E-mail ou senha incorretos.';
    if (/email not confirmed/i.test(msg)) return 'Confirme seu e-mail antes de entrar.';
    if (/failed to fetch|network/i.test(msg)) return 'Sem conexão com o servidor. Verifique a internet.';
    if (/rate limit|too many/i.test(msg)) return 'Muitas tentativas. Aguarde alguns minutos.';
    if (/password should be at least/i.test(msg)) return 'A nova senha precisa ter pelo menos 8 caracteres.';
    return msg || 'Não foi possível concluir. Tente novamente.';
  }

  async function isMember() {
    const sb = getClient();
    if (!sb || !session) return false;
    try {
      const { data, error } = await sb.rpc('is_erp_member');
      if (error) throw error;
      return data === true;
    } catch (error) {
      // Offline: confia na sessão salva; o banco recusa de qualquer jeito se não for membro.
      return /failed to fetch|network/i.test(String(error && error.message)) ? true : false;
    }
  }

  function el(id) { return document.getElementById(id); }

  function setGateMode(mode) {
    const gate = el('authGate');
    if (!gate) return;
    gate.dataset.mode = mode;
    const login = el('authLoginFields');
    const recover = el('authRecoverFields');
    const submit = el('authSubmitLabel');
    const sub = el('authSub');
    if (login) login.hidden = mode !== 'login';
    if (recover) recover.hidden = mode !== 'recovery';
    if (submit) submit.textContent = mode === 'recovery' ? 'Salvar nova senha' : 'Entrar';
    if (sub) {
      sub.textContent = mode === 'recovery'
        ? 'Defina sua nova senha de acesso.'
        : 'Acesso restrito à operação.';
    }
  }

  function showError(message) {
    const box = el('authError');
    if (!box) return;
    box.textContent = message || '';
    box.hidden = !message;
  }

  function openGate(mode) {
    const gate = el('authGate');
    if (!gate) return;
    setGateMode(mode || 'login');
    gate.hidden = false;
    document.body.classList.add('auth-pending');
    const focus = mode === 'recovery' ? el('authNewPassword') : el('authEmail');
    if (focus) window.setTimeout(() => focus.focus(), 30);
  }

  function closeGate() {
    const gate = el('authGate');
    if (gate) gate.hidden = true;
    document.body.classList.remove('auth-pending');
    showError('');
  }

  function updateIdentity() {
    const email = session && session.user ? session.user.email : '';
    document.querySelectorAll('[data-auth-email]').forEach((node) => {
      node.textContent = email || '—';
    });
  }

  async function finishLogin() {
    if (!(await isMember())) {
      showError('Este usuário não está liberado no ERP. Peça ao administrador para cadastrá-lo.');
      await getClient().auth.signOut();
      session = null;
      openGate('login');
      return;
    }
    LEGACY_KEYS.forEach((key) => { try { window.localStorage.removeItem(key); } catch (e) { /* ignore */ } });
    closeGate();
    updateIdentity();
    readyResolve(session);
    document.dispatchEvent(new CustomEvent('erp:auth-ready', { detail: { session } }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    showError('');
    const sb = getClient();
    if (!sb) {
      showError('Não foi possível carregar o módulo de login. Recarregue a página.');
      return;
    }
    const button = event.submitter || el('authForm').querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      if (el('authGate').dataset.mode === 'recovery') {
        const next = el('authNewPassword').value;
        if (String(next).length < 8) throw new Error('Password should be at least 8 characters');
        const { error } = await sb.auth.updateUser({ password: next });
        if (error) throw error;
        el('authNewPassword').value = '';
        toast('success', 'Senha atualizada', 'Use a nova senha nos próximos acessos.');
        await finishLogin();
        return;
      }
      const email = el('authEmail').value.trim();
      const password = el('authPassword').value;
      if (!email || !password) {
        showError('Informe e-mail e senha.');
        return;
      }
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      session = data.session;
      el('authPassword').value = '';
      await finishLogin();
      toast('success', 'Acesso liberado', 'Bem-vindo ao The3dig ERP.');
    } catch (error) {
      showError(translateError(error));
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function handleForgot() {
    showError('');
    const sb = getClient();
    const email = el('authEmail') ? el('authEmail').value.trim() : '';
    if (!email) {
      showError('Digite seu e-mail acima e clique de novo em "Esqueci minha senha".');
      return;
    }
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      showError(translateError(error));
      return;
    }
    showError('');
    toast('info', 'E-mail enviado', 'Abra o link recebido para criar uma nova senha.');
  }

  async function logout() {
    const sb = getClient();
    try {
      if (window.ERP && window.ERP.SupabaseSync && window.ERP.SupabaseSync.flushBeforeLogout) {
        await window.ERP.SupabaseSync.flushBeforeLogout();
      }
    } catch (error) { /* segue com a saída */ }
    if (sb) await sb.auth.signOut();
    window.location.reload();
  }

  async function changePassword(current, next) {
    const sb = getClient();
    if (!sb || !session) return { ok: false, error: 'Faça login primeiro.' };
    if (String(next || '').length < 8) {
      return { ok: false, error: 'A nova senha precisa ter pelo menos 8 caracteres.' };
    }
    const check = await sb.auth.signInWithPassword({ email: session.user.email, password: String(current || '') });
    if (check.error) return { ok: false, error: 'Senha atual incorreta.' };
    const { error } = await sb.auth.updateUser({ password: String(next) });
    if (error) return { ok: false, error: translateError(error) };
    return { ok: true };
  }

  async function getAccessToken() {
    const sb = getClient();
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    session = data.session || session;
    return session ? session.access_token : null;
  }

  function bindSettings() {
    const logoutBtn = el('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', logout);
    const changeBtn = el('changePasswordBtn');
    if (changeBtn) {
      changeBtn.addEventListener('click', async () => {
        const current = el('currentPassword');
        const next = el('newPassword');
        const result = await changePassword(current ? current.value : '', next ? next.value : '');
        if (!result.ok) {
          toast('warning', 'Senha não alterada', result.error);
          return;
        }
        if (current) current.value = '';
        if (next) next.value = '';
        toast('success', 'Senha alterada', 'Use a nova senha no próximo acesso.');
      });
    }
  }

  async function start() {
    bindSettings();
    const form = el('authForm');
    if (form) form.addEventListener('submit', handleSubmit);
    const forgot = el('authForgotBtn');
    if (forgot) forgot.addEventListener('click', handleForgot);

    const sb = getClient();
    if (!sb) {
      openGate('login');
      showError('Não foi possível carregar o módulo de login. Verifique a conexão e recarregue.');
      return;
    }

    sb.auth.onAuthStateChange((event, next) => {
      session = next || null;
      if (event === 'PASSWORD_RECOVERY') openGate('recovery');
      if (event === 'SIGNED_OUT') updateIdentity();
    });

    const isRecovery = NEEDS_PASSWORD;
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (isRecovery) {
      openGate('recovery');
      return;
    }
    if (session) {
      await finishLogin();
    } else {
      openGate('login');
    }
  }

  window.ERP = window.ERP || {};
  window.ERP.Auth = {
    ready,
    get client() { return getClient(); },
    getAccessToken,
    get user() { return session ? session.user : null; },
    isAuthenticated: () => Boolean(session),
    logout,
    changePassword
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
