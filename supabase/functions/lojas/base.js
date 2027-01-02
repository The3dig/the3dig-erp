/* The3dig ERP — peças pequenas que todas as lojas usam. */

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

export const ERP_URL = 'https://the3dig.github.io/the3dig-erp/';

/** Erro com texto pronto para a pessoa ler. */
export class Recusa extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

/** A loja não aceita mais o acesso: só a pessoa, autorizando de novo, resolve. */
export const revoked = (name) => new Recusa(409, `${name}: a autorização venceu. Toque em Conectar de novo.`, { revoked: true });

/** Chave do aplicativo errada (ou renovada no site da loja): autorizar de novo não adianta. */
export const badKeys = (name) => new Recusa(502, `${name} não aceitou a chave do aplicativo. Cole de novo em Lojas → Configurar → Trocar a chave.`);

/** O que dizer de um erro: serve para o texto pronto da loja e para o defeito inesperado. */
export const textOf = (error) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

export const iso = (time) => new Date(time).toISOString();

/** Data ou hora como a pessoa lê, no relógio de Brasília. */
export const brasilia = (time, format) => new Date(time).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...format });
export const dayOf = (time) => brasilia(time, { day: '2-digit', month: '2-digit' });

/** Lista para o filtro `in` do banco. As aspas protegem código com vírgula ou parêntese. */
export const inList = (values) => `in.${encodeURIComponent(`(${values.map((value) => `"${value.replace(/["\\]/g, '\\$&')}"`).join(',')})`)}`;

export const cents = (value) => Math.round((Number(value) || 0) * 100 + 1e-7) / 100;

export function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Assinatura HMAC-SHA256, do jeito que a Shopee e o Magalu conferem. */
export async function hmac(secret, text) {
  const bytes = (value) => new TextEncoder().encode(value);
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(text)));
  return Array.from(signed, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Faz para todos, cinco por vez, e devolve na mesma ordem. */
export async function byFives(list, work) {
  const out = [];
  for (const part of chunk(list, 5)) out.push(...await Promise.all(part.map((one) => work(one))));
  return out;
}

/**
 * Taxa de cada linha quando a loja só diz quanto vai repassar pelo pedido todo (`net`): a diferença
 * é repartida pelo valor das linhas, e os centavos que sobram ficam na última.
 */
export function feesFrom(net, values) {
  const sold = values.reduce((sum, value) => sum + value, 0);
  let left = cents(sold - net);
  return values.map((value, index) => {
    const part = index === values.length - 1 ? left : cents((sold - net) * (value / (sold || 1)));
    left = cents(left - part);
    return part;
  });
}
