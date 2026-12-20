# Integração com o Mercado Livre

O que a integração faz:

- **Conectar**: login oficial no Mercado Livre (OAuth com PKCE). O token fica só no servidor.
- **Sincronizar**: traz todos os anúncios (com variações) e os pedidos. Cada pedido pago
  vira uma venda no ERP, com custo, tarifa do ML e lucro, e **baixa o estoque uma única vez**.
  Pedido cancelado estorna o estoque.
- **Pedido em tempo real**: o webhook recebe o aviso do ML e lança a venda na hora.
- **Enviar estoque / estoque + preços**: o ERP mostra a lista de mudanças e pede confirmação
  antes de alterar os anúncios. Anúncios Full (fulfillment) são ignorados no estoque.

Regras importantes:

- O vínculo é pelo **SKU**: atributo *SKU* do anúncio (SELLER_SKU) ou *código do vendedor*.
  Anúncios sem SKU igual ao do ERP aparecem como "sem SKU no ERP".
- Pedidos **anteriores à conexão** entram como venda, mas **não** baixam estoque
  (o estoque do ERP já refletia essas vendas).
- Com o canal **pausado** (chave no cartão), pedidos novos entram como venda sem baixar estoque.
- O preço enviado é o do canal Mercado Livre na precificação do produto.

## 1. Criar o app no Mercado Livre (10 min)

1. Acesse https://developers.mercadolivre.com.br → **Minhas aplicações → Criar aplicação**
   (com a conta da loja).
2. Preencha:
   - **URI de redirect**: `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-auth`
   - **Escopos**: leitura e escrita (*read*, *write*) e *offline_access*.
   - **Tópicos de notificação**: *Orders* (orders_v2) e *Items*.
   - **URL de retorno de notificações**: `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-webhook`
   - **PKCE**: pode deixar ligado.
3. Guarde o **App ID** e a **Secret Key**. Não cole esses valores em chat nem no código.

## 2. Configurar os segredos das funções

Supabase → **Edge Functions → Secrets** (ou pela CLI `supabase secrets set`):

| Nome | Valor |
|---|---|
| `ML_CLIENT_ID` | App ID do passo 1 |
| `ML_CLIENT_SECRET` | Secret Key do passo 1 |
| `ML_REDIRECT_URI` | `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-auth` |
| `APP_URL` | endereço do ERP, ex.: `https://the3dig.github.io/the3dig-erp/` |
| `CRON_SECRET` | uma senha longa aleatória (só se for usar o agendamento) |

`SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já existem automaticamente nas funções.

## 3. Publicar as funções

Com a [CLI do Supabase](https://supabase.com/docs/guides/cli):

```bash
supabase login
supabase link --project-ref rwjheemokriawyxzkinj
supabase functions deploy ml-auth ml-sync ml-webhook
```

`supabase/config.toml` já desliga a verificação automática de JWT dessas funções: elas
conferem o login por conta própria, e o retorno do OAuth e o webhook chegam sem token.

## 4. Conectar

No ERP: **Marketplaces → Mercado Livre → Conectar**, autorize no site do ML e, de volta
ao ERP, clique em **Sincronizar**.

## 5. (Opcional) Sincronização agendada

O webhook já lança os pedidos na hora. Como rede de segurança, dá para rodar a
sincronização a cada 30 minutos. No SQL Editor (ative antes as extensões `pg_cron` e
`pg_net` em Database → Extensions), trocando `SEU_CRON_SECRET`:

```sql
select cron.schedule(
  'ml-sync-30min',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := 'https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'SEU_CRON_SECRET'),
    body := '{"action":"cron"}'::jsonb
  );
  $$
);
```

## Diagnóstico

Tudo que as integrações fazem fica registrado em `public.integration_log`:

```sql
select created_at, kind, message, detail from public.integration_log order by created_at desc limit 50;
```

## Próximos canais

O front-end já está pronto para receber novos canais (`assets/js/integrations.js`,
mapa `SUPPORTED`). Cada canal precisa de cadastro de desenvolvedor próprio:
Shopee Open Platform, Amazon SP-API, Magalu e TikTok Shop Partner. O padrão das funções
`ml-*` (OAuth, tokens no servidor, mapeamento puro testável) serve de modelo.
