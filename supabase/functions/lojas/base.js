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

export const cents = (value) => Math.round((Number(value) || 0) * 100 + 1e-7) / 100;

export function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
