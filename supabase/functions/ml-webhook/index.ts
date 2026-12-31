// ml-webhook — endereço de avisos que está cadastrado no aplicativo do Mercado Livre.
// Só repassa: quem trata o aviso é a função "lojas". O Mercado Livre quer resposta em meio segundo.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

Deno.serve(async (request: Request) => {
  if (request.method === 'POST') {
    const body = await request.text();
    EdgeRuntime.waitUntil(fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/lojas/aviso/mercadolivre`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body
    }).catch(() => {})); // perdeu o aviso? O relógio do banco busca o pedido em até 3 minutos.
  }
  return new Response(null);
});
