# Lojas ligadas ao ERP

O ERP conversa **direto** com cada loja, sem outro ERP no meio.

## O que acontece sozinho

- **Vendeu**: a loja avisa, o ERP lê o pedido, registra a venda (com tarifa, frete e lucro),
  baixa o estoque **uma vez só** e corrige a quantidade em todos os anúncios, de todas as lojas.
- **Cancelou antes de enviar**: a peça volta ao estoque na hora.
- **Cancelou depois de enviar**: o ERP pergunta "a peça voltou?" antes de pôr de volta.
- **Comprou e ainda não pagou** (Pix, boleto): a peça fica **reservada**. As outras lojas já mostram
  uma a menos; se não pagar, ela volta à venda.
- **Vendeu sem ter**: aviso vermelho no ERP e no celular.
- **Autorização vencida**: aviso no celular e o botão **Conectar de novo**. As vendas do período sem
  acesso entram, e baixam o estoque, assim que a loja volta.
- **Aviso perdido**: de minuto em minuto o banco acorda o servidor; os pedidos são buscados a cada
  poucos minutos, e anúncios e pedidos em aberto são conferidos de hora em hora.

## Regras

- O vínculo é pelo **SKU** do anúncio. Anúncio sem SKU (ou com SKU que o ERP não conhece) aparece em
  **Anúncios → Sem produto**: escolha o produto e o vínculo fica guardado.
- Pedidos **pagos antes de ligar a loja** entram como histórico e **não** mexem no estoque.
- **Reserva** e **teto** por loja (em Lojas → Configurar): guardar 1 peça, ou mostrar no máximo 8.
- Anúncio no estoque da própria loja (Full) ou em revisão não é alterado.
- **Não mexer** (o cadeado em Anúncios): o produto que vende bem fica como está naquela loja. As vendas
  continuam baixando o estoque, mas a loja não recebe quantidade nem preço. O ERP só avisa se ele acabar
  aqui e continuar à venda lá.
- O preço só muda quando alguém toca em **Mandar os preços do ERP**.

## Como o código está dividido

| Arquivo | O que faz |
|---|---|
| `supabase/functions/lojas/nucleo.js` | Portas, login, acesso às lojas, filas e rotinas. Igual para todas |
| `supabase/functions/lojas/mercadolivre.js` | Só traduz o jeito do Mercado Livre |
| `supabase/functions/lojas/avisos.js` | Aviso de venda no celular, sem serviço pago |
| `supabase/migrations/20261231000000_motor_de_estoque.sql` | O motor: quem baixa, devolve e calcula é o banco |
| `supabase/migrations/20261231200000_nao_mexer.sql` | O cadeado dos anúncios que vendem bem |
| `supabase/migrations/20270101120000_controle.sql` | O papel de cada foto, a capa e a lista do que fazer |

Loja nova = um arquivo novo com as mesmas funções de `mercadolivre.js`, registrado em `STORES`.

## Publicar o servidor

Funções no Supabase: `lojas` (tudo) e os atalhos `ml-auth` e `ml-webhook` (endereços que já estão
cadastrados no aplicativo do Mercado Livre). As três ficam com **Verify JWT desligado**, como em
`supabase/config.toml`: a própria função confere quem está chamando.

```bash
supabase functions deploy lojas ml-auth ml-webhook --project-ref rwjheemokriawyxzkinj
```

Sem a CLI, pelo painel (Edge Functions → Deploy a new function → Via Editor), a função `lojas` cabe em
poucas linhas: ela busca o código aqui no GitHub, **preso a uma versão já testada**.

```ts
import { createLojas } from 'https://raw.githubusercontent.com/The3dig/the3dig-erp/<COMMIT>/supabase/functions/lojas/nucleo.js';

const lojas = createLojas({
  env: (name) => (name ? Deno.env.get(name) ?? '' : ''),
  waitUntil: (promise) => EdgeRuntime.waitUntil(promise)
});

Deno.serve((request) => lojas.handle(request));
```

Para atualizar, troque `<COMMIT>` pelo número do commit novo de `main` e publique de novo. `ml-auth` e
`ml-webhook` são copiados inteiros.

O relógio de 1 minuto usa as extensões `pg_cron` e `pg_net`, que a migração liga.

## Cada loja

### Mercado Livre — falta a chave secreta e autorizar

No servidor já estão `ML_CLIENT_ID` e `ML_REDIRECT_URI`. A **Chave secreta** do aplicativo é colada no
próprio ERP (**Lojas → Mercado Livre → Como ligar**): a tela pede só a chave que falta e ela vai direto
para o cofre do servidor. Depois é **Conectar** e autorizar com a conta da loja. A autorização vale
6 meses parada; usando, ela se renova sozinha.

No aplicativo (developers.mercadolivre.com.br → Minhas aplicações):

- Retorno: `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-auth`
- Avisos: `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-webhook`, tópicos
  *orders_v2*, *items* e *shipments*
- Permissões: leitura, escrita e acesso offline

### Shopee — depende de aprovação

Exige CNPJ e pelo menos 1 venda concluída nos últimos 30 dias. Em open.shopee.com, cadastro
"Registered Business Seller" e aplicativo "Seller In House System"; a aprovação leva de 1 a 2 dias.
A chave do aplicativo vence em 180 dias e a autorização em 365.

### Magalu — depende do login da empresa

Aplicativo criado com a conta PJ da loja. O pedido traz os valores já com o desconto do Magalu.

### Amazon — só no plano Profissional

A Amazon só libera a API para o plano Profissional, e a aprovação passa de 2 semanas. A chave vence
em 180 dias.

### TikTok Shop — sem ligação por enquanto

O TikTok só libera para lojas com gerente de conta. Enquanto isso os anúncios ficam anotados à mão em
**Anúncios**. Ao registrar a venda no ERP, a quantidade anotada desce junto (o TikTok já baixou a dele);
ao cancelar, sobe. Para isso, deixe ligada a "Reposição automática" em Produtos → Gerenciar estoque do
TikTok: ela repõe os pedidos cancelados e devolvidos. O ERP só pede correção quando a loja mostra mais do
que deveria, ou menos da metade.

## Se algo der errado

Tudo que o servidor faz de importante fica anotado por 90 dias:

```sql
select created_at, channel, kind, message, detail
from public.integration_log order by created_at desc limit 50;
```

| Na tela | O que fazer |
|---|---|
| "A autorização venceu" | Lojas → Conectar de novo |
| "Quantidade errada" em um anúncio | Anúncios → Tentar de novo; o motivo da recusa aparece na linha |
| "Falta dizer o produto" em uma venda | Vendas → Qual produto é? |
| Nada chega há horas | O projeto grátis do Supabase dorme após 1 semana sem uso: abra o painel e reative |
