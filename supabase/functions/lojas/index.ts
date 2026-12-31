// lojas — o servidor que fala com as lojas (vendas, anúncios e estoque). A lógica está em nucleo.js.
import { createLojas } from './nucleo.js';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const lojas = createLojas({
  env: (name: string) => (name ? Deno.env.get(name) ?? '' : ''),
  // Responde na hora e termina o serviço em segundo plano.
  waitUntil: (promise: Promise<unknown>) => {
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(promise);
  }
});

Deno.serve((request: Request) => lojas.handle(request));
