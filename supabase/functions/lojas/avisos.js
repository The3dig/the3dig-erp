/* The3dig ERP — aviso de venda no celular, mesmo com o ERP fechado (Web Push, sem serviço pago).
 * O texto vai cifrado para cada aparelho: nem o Google nem a Apple conseguem ler (RFC 8291). */
import { base64url, brasilia, ERP_URL } from './base.js';

const P256 = { name: 'ECDH', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

const bytes = (value) => new TextEncoder().encode(value);
const fromBase64url = (value) => Uint8Array.from(atob(String(value).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function join(...parts) {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  parts.forEach((part) => { out.set(part, at); at += part.length; });
  return out;
}

async function derive(secret, salt, info, size) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, size * 8));
}

/** Cifra o texto para um aparelho só. */
export async function seal(message, device) {
  const theirs = fromBase64url(device.p256dh);
  const pair = await crypto.subtle.generateKey(P256, true, ['deriveBits']);
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, P256, false, []) }, pair.privateKey, 256);
  const secret = await derive(shared, fromBase64url(device.auth), join(bytes('WebPush: info\0'), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await derive(secret, salt, bytes('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await derive(secret, salt, bytes('Content-Encoding: nonce\0'), 12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(bytes(message), new Uint8Array([2]))));
  // Cabeçalho: sal, tamanho do bloco (4096) e a nossa chave pública.
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

const money = (value) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const itemsText = (order) => order.items.map((item) => `${item.qty}× ${item.name}`).join(', ');

/** `short`: vendeu sem ter; `gone`: esta venda levou a última peça. */
export function saleMessage(store, { order, sale, unknown, short, gone = [] }) {
  const total = order.items.reduce((sum, item) => sum + item.unit_price * item.qty, 0);
  const until = order.ship_by && brasilia(order.ship_by, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const lines = [itemsText(order)];
  if (short.length) lines.push(`Sem estoque: ${short.join(', ')}. Compre para entregar ou cancele.`);
  if (gone.length) lines.push(`Acabou: ${gone.join(', ')}. Compre mais para continuar vendendo.`);
  if (unknown.length) lines.push('Abra o ERP e diga qual é o produto.');
  if (until) lines.push(`Enviar até ${until}`);
  return { title: `Vendeu no ${store.name}: ${money(total)}`, body: lines.join('\n'), tag: sale, hash: '#vendas' };
}

export const cancelMessage = (store, { order, sale }) => ({
  title: `Cancelaram um pedido no ${store.name}`,
  body: `${itemsText(order) || `Pedido ${order.external_id}`}\nSe ainda não enviou, não envie.`,
  tag: sale,
  hash: '#vendas'
});

/** Problema que só a pessoa resolve: sem isto, a loja ficaria parada até alguém abrir o ERP. */
export const troubleMessage = (store, message) => ({
  title: `${store.name} precisa de você`, body: message, tag: `loja-${store.id}`, hash: '#marketplaces'
});

export function createAvisos({ db, http, now }) {
  /** Chave que identifica o ERP nos aparelhos. Nasce sozinha na primeira vez e não muda mais. */
  async function identity() {
    const read = async () => (await db.select('server_vault', 'key=eq.avisos&select=value'))[0];
    const saved = await read();
    if (saved) return saved.value;
    const pair = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
    await db.insertNew('server_vault', [{
      key: 'avisos',
      value: {
        publicKey: base64url(await crypto.subtle.exportKey('raw', pair.publicKey)),
        privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey)
      }
    }], 'key');
    return (await read()).value; // dois pedidos ao mesmo tempo: vale o primeiro que gravou
  }

  async function signature(me, endpoint) {
    const part = (value) => base64url(bytes(JSON.stringify(value)));
    const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now() / 1000) + 12 * 3600, sub: ERP_URL })}`;
    const key = await crypto.subtle.importKey('jwk', me.privateKey, SIGN, false, ['sign']);
    const signed = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(text));
    return `vapid t=${text}.${base64url(signed)}, k=${me.publicKey}`;
  }

  /** Manda para todos os aparelhos (ou só para os de uma pessoa). Devolve em quantos chegou. */
  async function send(message, user) {
    const devices = await db.select('push_devices', `select=endpoint,p256dh,auth,failures${user ? `&user_id=eq.${user}` : ''}&order=endpoint`);
    if (!devices.length) return 0;
    const me = await identity();
    let delivered = 0;
    await Promise.all(devices.map(async (device) => {
      const where = `endpoint=eq.${encodeURIComponent(device.endpoint)}`;
      try {
        const reply = await http('Avisos', device.endpoint, {
          method: 'POST',
          headers: {
            Authorization: await signature(me, device.endpoint),
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: '86400',
            Urgency: 'high'
          },
          text: await seal(JSON.stringify(message), device)
        });
        if (reply.ok) {
          delivered += 1;
          if (device.failures) await db.update('push_devices', where, { failures: 0 });
        } else if ([404, 410].includes(reply.status) || device.failures >= 9) {
          await db.remove('push_devices', where); // desligou os avisos ou trocou de aparelho
        } else {
          await db.update('push_devices', where, { failures: device.failures + 1 });
        }
      } catch (_) { /* serviço de avisos fora do ar: a venda já está no ERP */ }
    }));
    return delivered;
  }

  return { send, status: async () => ({ publicKey: (await identity()).publicKey }) };
}
