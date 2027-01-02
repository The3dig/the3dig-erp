# Lojas ligadas ao ERP

O ERP conversa **direto** com cada loja, sem outro ERP no meio.

## O que acontece sozinho

- **Vendeu**: a loja avisa, o ERP lê o pedido, registra a venda (com tarifa, frete e lucro),
  baixa o estoque **uma vez só** e corrige a quantidade em todos os anúncios, de todas as lojas.
- **A loja ainda não disse quanto cobrou**: o lucro usa a taxa cadastrada em Lojas → Configurar. Quando o
  valor final chega, o ERP acerta a taxa, o lucro e o que há para receber daquela venda.
- **Cancelou antes de enviar**: a peça volta ao estoque na hora.
- **Cancelou depois de enviar**: o ERP pergunta "a peça voltou?" antes de pôr de volta.
- **Comprou e ainda não pagou** (Pix, boleto): a peça fica **reservada**. As outras lojas já mostram
  uma a menos; se não pagar, ela volta à venda.
- **Vendeu sem ter**: aviso vermelho no ERP e no celular.
- **Autorização vencida**: aviso no celular e o botão **Conectar de novo**. As vendas do período sem
  acesso entram, e baixam o estoque, assim que a loja volta.
- **Tem coisa com hora para resolver**: aparece em **Atenção**, no alto do Painel, e toca no celular uma
  vez só. Em qualquer loja: pedido que precisa sair hoje, anúncio parado com mercadoria na prateleira e loja
  que o ERP não consegue ler há mais de uma hora. No Mercado Livre, também: pergunta sem resposta, mensagem
  de cliente, reclamação aberta, anúncio que ele vai pausar por causa do catálogo e anúncio que ele mesmo
  pausou. Resolvido o problema, o aviso some sozinho; **Já vi** esconde antes disso.
- **Aviso perdido**: de minuto em minuto o banco acorda o servidor; os pedidos são buscados a cada
  poucos minutos, e anúncios e pedidos em aberto são conferidos de hora em hora.

## Regras

- **Taxa no preço planejado**: a cadastrada em Lojas → Configurar, trocada pela faixa do preço quando a loja
  cobra diferente (`FEE_TIERS`, em `assets/js/store.js`). No Mercado Livre abaixo de R$ 19, comissão e frete
  juntos dão cerca de 43,5% do preço, sem valor fixo (medido em 01/01/2027). Venda já gravada não muda.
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
| `supabase/functions/lojas/mercadolivre.js`, `shopee.js`, `magalu.js` | Cada um só traduz o jeito da sua loja |
| `supabase/functions/lojas/base.js` | O que as lojas usam em comum (assinatura, divisão da taxa, recusas) |
| `supabase/functions/lojas/avisos.js` | Aviso de venda no celular, sem serviço pago |
| `supabase/functions/lojas/vigia.js` | O que precisa da pessoa: compara com o que já foi avisado e toca o celular uma vez só |
| `supabase/migrations/20261231000000_motor_de_estoque.sql` | O motor: quem baixa, devolve e calcula é o banco |
| `supabase/migrations/20261231200000_nao_mexer.sql` | O cadeado dos anúncios que vendem bem |
| `supabase/migrations/20270101120000_controle.sql` | O papel de cada foto, a capa e a lista do que fazer |
| `supabase/migrations/20270101200000_taxa_certa.sql` | A taxa da venda: a cadastrada até a loja dizer a real |
| `supabase/migrations/20270101230000_marcas.sql` | Em quais lojas o anúncio de cada produto já está perfeito |
| `supabase/migrations/20270102000000_vigia.sql` | Os avisos das lojas; a pessoa só consegue marcar "já vi" |

Loja nova = um arquivo novo com as mesmas funções de `mercadolivre.js`, registrado em `STORES`. A função
`watch` (o que a loja pede à pessoa) é opcional.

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

Ao colar uma chave, o ERP diz só quantas letras vieram. O que claramente não é chave (a senha que o navegador
ofereceu, um pedaço, texto com espaço ou @) não é guardado. O formato de cada campo fica em `GUIDES`, em
`assets/js/integrations.js`: se uma loja mudar o dela, é lá que se acerta.

### Mercado Livre — ligado em 01/01/2027

No servidor estão `ML_CLIENT_ID` e `ML_REDIRECT_URI`. A **Chave secreta** do aplicativo foi colada no
próprio ERP e fica no cofre do servidor; para trocar, **Lojas → Mercado Livre → Trocar a chave**. A
autorização vale 6 meses parada; usando, ela se renova sozinha.

No aplicativo (developers.mercadolivre.com.br → Minhas aplicações):

- Retorno: `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-auth`
- Avisos: `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/ml-webhook`, tópicos
  *orders_v2*, *items* e *shipments*
- Permissões: leitura, escrita e acesso offline. Para o ERP ver perguntas, mensagens e reclamações, também
  **Comunicação pré e pós-venda**

### Shopee — código pronto, falta a aprovação da Shopee

Exige CNPJ e pelo menos 1 pedido nos últimos 30 dias. A Shopee responde em até 3 dias úteis.

1. Em open.shopee.com, criar o login de desenvolvedor (o e-mail não muda depois; não precisa ser o da loja).
2. Console → App Management → App List → **Shopee Seller**: entrar com o login da loja, tipo
   **Registered Business Seller**, dados da empresa, enviar. *Key Account Manager* fica vazio.
3. Aprovado, criar o aplicativo na categoria **Seller In-House System** (não dá para trocar depois).
4. **Go Live**: no domínio de retorno (*Live Redirect URL Domain*), `rwjheemokriawyxzkinj.supabase.co`.
   Não ligar a lista de IPs (*IP whitelist*): o Supabase não tem IP fixo, e ela só serve para receber
   endereço e telefone de comprador, que o ERP não usa.
5. Colar no ERP o **Partner ID** e a **Partner Key** do tipo *Live* e tocar em Conectar, com o login da
   loja (não o da conta principal que junta lojas).
6. Console → **Push Mechanism**: endereço de avisos
   `https://rwjheemokriawyxzkinj.supabase.co/functions/v1/lojas/aviso/shopee`, ligar *order_status_push*.

O que é diferente lá: a taxa real vem da conta do repasse (`get_escrow_detail`), que pode mudar até o pedido
terminar; anúncio em promoção não aceita preço novo; a chave do aplicativo vence em 180 dias e a
autorização em até 365 (o dia aparece na tela da loja).

### Magalu — código pronto, falta criar o aplicativo

Não tem fila de aprovação. O aplicativo só se cria com o programa oficial `idm`
(github.com/luizalabs/id-magalu-cli), entrando com a conta PJ da loja:

```bash
./idm login
./idm client create --name "The3dig ERP" --description "Estoque e pedidos da loja The3dig" \
  --terms-of-use "https://the3dig.github.io/the3dig-erp/termos.html" \
  --privacy-term "https://the3dig.github.io/the3dig-erp/privacidade.html" \
  --redirect-uris "https://rwjheemokriawyxzkinj.supabase.co/functions/v1/lojas/retorno/magalu" \
  --audience "https://api.magalu.com https://services.magalu.com" \
  --scopes "<os de SCOPES, em magalu.js>" --scopes-default "<os mesmos>" \
  --access-token-exp 7200 --always-require-login false
```

A senha do aplicativo (*Client Secret*) aparece uma vez só. Os avisos o próprio ERP pede ao conectar.

O que é diferente lá: cada variação é um SKU separado (o código do anúncio é o próprio SKU); um pedido pode
sair em vários pacotes, e o número do pacote é o do pedido com "-1" no fim; a taxa real vem do relatório
financeiro do pedido.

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
| "Falta permissão no aplicativo da loja para ver…" (só no registro acima) | Ligue a permissão no aplicativo da loja. Se a linha voltar no dia seguinte, conecte a loja de novo. O resto continua funcionando |
| Nada chega há horas | O projeto grátis do Supabase dorme após 1 semana sem uso: abra o painel e reative |
