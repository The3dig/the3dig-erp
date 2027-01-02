# Colocar a versão 3 no ar

A ordem importa. O app novo funciona com o banco antigo, e o banco novo funciona com o app antigo:
dá para parar entre um passo e outro sem quebrar nada.

## 1. App

Envie os arquivos para `main`. O GitHub Pages publica em 1 minuto. Em cada aparelho, toque em
**Atualizar agora** quando o botão aparecer.

## 2. Banco

No **SQL Editor** do Supabase:

1. Cópia de segurança, dentro do próprio banco:

   ```sql
   create schema if not exists copia_antes_v3;
   create table copia_antes_v3.products as table public.products;
   create table copia_antes_v3.sales as table public.sales;
   create table copia_antes_v3.stock_movements as table public.stock_movements;
   create table copia_antes_v3.cash_entries as table public.cash_entries;
   create table copia_antes_v3.marketplaces as table public.marketplaces;
   revoke all on schema copia_antes_v3 from public, anon, authenticated;
   ```

2. Todo o conteúdo de `supabase/migrations/20261231000000_motor_de_estoque.sql`. Pode ser rodado
   mais de uma vez.
3. Todo o conteúdo de `supabase/migrations/20261231200000_nao_mexer.sql`.
4. Todo o conteúdo de `supabase/migrations/20270101120000_controle.sql` e, depois, de
   `supabase/migrations/20270101200000_taxa_certa.sql`. Rodou o motor de novo? Rode estes dois também,
   por último.
5. Todo o conteúdo de `supabase/migrations/20270101230000_marcas.sql` e, depois, de
   `supabase/migrations/20270102000000_vigia.sql`.
6. Conferência: `supabase/tests/motor_de_estoque.sql` dentro de `begin; … rollback;`. Não dá erro e
   não grava nada.

## 3. Servidor das lojas

Publique `lojas`, `ml-auth` e `ml-webhook` com **Verify JWT desligado**
([detalhes](INTEGRACOES.md#publicar-o-servidor)).

## 4. Ligar a primeira loja

1. Lojas → Mercado Livre → **Conectar** e autorize com a conta da loja.
2. Anúncios: resolva os que ficaram **sem produto**.
3. Confira as diferenças que o ERP mostra em Lojas → Configurar. Feche o cadeado, em Anúncios, do que
   está vendendo bem e deve ficar como está.
4. Desligue o estoque desta loja no sistema antigo e só então ligue **Corrigir a quantidade sozinho**.
   Dois sistemas corrigindo a mesma loja brigam entre si.
5. Pare qualquer rotina que ainda anote as vendas desta loja no ERP por fora. O pedido repetido é
   reconhecido pelo número, mas não há motivo para manter os dois caminhos.

## Liberar uma pessoa

Supabase → Authentication → Users → Add user. Depois, no SQL Editor:

```sql
insert into public.erp_members (user_id, email)
select id, email from auth.users where email = 'EMAIL@exemplo.com'
on conflict (user_id) do nothing;
```

## Se algo der errado

| Sintoma | Causa provável | Solução |
|---|---|---|
| "Este usuário não está liberado no ERP" | falta em `erp_members` | rode o insert acima |
| "O servidor das lojas ainda não foi publicado" | passo 3 | publique a função `lojas` |
| "Entre no ERP de novo" ao mexer em Lojas | Verify JWT ligado ou login vencido | desligue a opção; saia e entre |
| Venda da loja não aparece | ver `integration_log` | [diagnóstico](INTEGRACOES.md#se-algo-der-errado) |

Para voltar um dado, compare com o schema `copia_antes_v3`. Depois de algumas semanas sem problema ele
pode ser apagado.
