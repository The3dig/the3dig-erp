/* The3dig ERP — aviso de venda neste aparelho, mesmo com o ERP fechado.
 * O navegador cria um endereço só deste aparelho; o servidor das lojas manda o aviso cifrado para ele. */
(function () {
  'use strict';

  const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  let subscription = null;

  const toBase64url = (buffer) => window.btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromBase64url = (text) => Uint8Array.from(window.atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));

  /** vazio = não há o que oferecer aqui; instalar = iPhone só avisa com o ERP na Tela de Início. */
  function state() {
    if (!window.ERP.Integrations.pushKey) return '';
    if (!isSupported()) return isApplePhone() && !isInstalled() ? 'instalar' : '';
    if (window.Notification.permission === 'denied') return 'bloqueado';
    return subscription ? 'ligado' : 'desligado';
  }

  function deviceName() {
    const ua = navigator.userAgent;
    const system = /iPhone|iPad|Android|Windows|Mac/.exec(ua);
    return system ? system[0] : 'Aparelho';
  }

  function save() {
    const { endpoint, keys } = subscription.toJSON();
    return window.ERP.SupabaseSync.request('push_devices?on_conflict=endpoint', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ endpoint, p256dh: keys.p256dh, auth: keys.auth, device: deviceName(), failures: 0 }])
    });
  }

  /** Confere se este aparelho já recebe avisos (e se o servidor ainda sabe dele). */
  async function start() {
    if (!isSupported() || !window.ERP.Integrations.pushKey) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const current = registration && await registration.pushManager.getSubscription();
    if (!current || window.Notification.permission !== 'granted') return;
    if (toBase64url(current.options.applicationServerKey) !== window.ERP.Integrations.pushKey) {
      await current.unsubscribe(); // o servidor trocou de chave: este endereço não serve mais
      return;
    }
    subscription = current;
    await save();
  }

  async function enable() {
    if (await window.Notification.requestPermission() !== 'granted') {
      throw new Error('O navegador não deixou. Libere os avisos deste site nas configurações do aparelho.');
    }
    const registration = await navigator.serviceWorker.ready;
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromBase64url(window.ERP.Integrations.pushKey)
    });
    try {
      await save();
    } catch (error) {
      await subscription.unsubscribe();
      subscription = null;
      throw error;
    }
    return test();
  }

  async function disable() {
    const { endpoint } = subscription;
    await subscription.unsubscribe();
    subscription = null;
    await window.ERP.SupabaseSync.request(`push_devices?endpoint=eq.${encodeURIComponent(endpoint)}`, {
      method: 'DELETE', headers: { Prefer: 'return=minimal' }
    });
  }

  const test = () => window.ERP.Integrations.call('test_push');

  if ('serviceWorker' in navigator) {
    // Tocou no aviso com o ERP já aberto: vai para a tela certa.
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'ABRIR') window.location.hash = event.data.hash;
    });
  }

  window.ERP = window.ERP || {};
  window.ERP.Alerts = { state, start, enable, disable, test };
})();
