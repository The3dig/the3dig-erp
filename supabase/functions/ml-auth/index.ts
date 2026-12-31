// ml-auth — endereço de volta que está cadastrado no aplicativo do Mercado Livre.
// Só leva o navegador adiante: quem termina a ligação é a função "lojas".
Deno.serve((request: Request) => new Response(null, {
  status: 302,
  headers: { Location: `${Deno.env.get('SUPABASE_URL')}/functions/v1/lojas/retorno/mercadolivre${new URL(request.url).search}` }
}));
