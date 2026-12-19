# Implantação da v2.2 (login seguro, compras, clientes e kardex)

Faça os passos **na ordem** e de uma vez. Entre o passo 2 e o passo 3, o app
antigo para de acessar o banco; o novo só funciona depois do passo 3. A troca
leva poucos minutos.

## Antes de começar (5 min)

- Em todos os aparelhos que usam o ERP: confira se o chip do topo mostra
  **"Salvo no banco"**, para nenhuma alteração local ficar para trás.
- Opcional, mas recomendado: **Importar/Configurações → Exportar backup JSON**.

## 1. Criar seu usuário no Supabase

Painel do Supabase → projeto do ERP:

1. **Authentication → Users → Add user → Create new user**: seu e-mail e uma senha
   forte (mínimo 8 caracteres). Marque *Auto Confirm User*.
2. **Authentication → Sign In / Providers → Email**: desligue
   **"Allow new users to sign up"**. Assim ninguém cria conta sozinho.
3. **Authentication → URL Configuration → Site URL**: coloque o endereço do ERP
   (ex.: `https://the3dig.github.io/the3dig-erp/`) e adicione o mesmo em
   *Redirect URLs*. É para onde o link de "Esqueci minha senha" aponta.

## 2. Rodar a migração do banco

**SQL Editor → New query**, cole todo o conteúdo de
`supabase/migrations/20261219000000_seguranca_e_integracoes.sql` e clique em **Run**.

Depois rode, trocando o e-mail pelo seu:

```sql
insert into public.erp_members (user_id, email)
select id, email from auth.users where email = 'SEU-EMAIL@exemplo.com'
on conflict (user_id) do nothing;
```

Para liberar outra pessoa no futuro: crie o usuário (passo 1.1) e rode o mesmo
`insert` com o e-mail dela.

A mesma migração cria as tabelas novas da v2.2 (`stock_movements`, `customers`,
`suppliers`, `purchases`) e as colunas de expedição e cliente em `sales`. Ela pode
ser rodada mais de uma vez sem estragar nada. Vendas com mais de 3 dias entram
como "Entregue" na primeira vez, para a fila "A enviar" não começar lotada.

### Conferir

```sql
-- Deve listar o seu usuário:
select * from public.erp_members;
-- Deve mostrar policies "*_members" (e nenhuma "*_all"):
select tablename, policyname, roles from pg_policies where schemaname = 'public' order by 1;
-- Deve listar as 4 tabelas novas:
select table_name from information_schema.tables
 where table_schema = 'public' and table_name in ('stock_movements', 'customers', 'suppliers', 'purchases');
```

## 3. Publicar o app

Faça o merge do pull request desta versão em `main`. O GitHub Pages publica em
cerca de 1 minuto.

## 4. Primeiro acesso

1. Abra o ERP. Se o botão **"Atualizar agora"** aparecer, clique nele.
2. Entre com o e-mail e a senha do passo 1.
3. O ERP baixa tudo do banco. Confira produtos, vendas e caixa.
4. Repita em cada aparelho (celular, notebook).

### Roteiro de teste rápido (10 min)

1. **Vendas → Registrar venda** com um cliente novo. Confira o estoque baixando e o
   cliente aparecendo em **Clientes**.
2. Em **Produtos**, clique no ícone de relógio de um produto: o histórico (kardex)
   mostra a venda. Faça um ajuste de inventário com motivo.
3. **Compras → Importar XML da NF-e** com uma nota real de fornecedor. Vincule os
   itens aos produtos, clique em **Salvar e receber** e confira estoque, custo médio
   e a conta a pagar no **Caixa**.
4. **Vendas**: marque pedidos, imprima a **Lista de separação** e mude a expedição.
5. **Relatórios**: confira a DRE do mês.
6. Aperte **Ctrl+K** e busque um produto ou cliente.

## Se algo der errado

| Sintoma | Causa provável | Solução |
|---|---|---|
| "Este usuário não está liberado no ERP" | faltou o `insert` em `erp_members` | rode o insert do passo 2 |
| "E-mail ou senha incorretos" | senha errada ou usuário não confirmado | redefina em Authentication → Users |
| Chip "Modo offline" depois de logar | migração não rodou | rode o passo 2 e recarregue |
| Compras, clientes ou kardex somem ao recarregar | tabelas novas não criadas | rode a migração de novo (passo 2) |
| Comprovante antigo do caixa não abre | bucket virou privado | já tratado: o ERP gera um link temporário; basta estar logado |

## Voltar atrás (só em emergência)

Reverter o merge no GitHub devolve o app antigo, mas ele **não** funciona com o
banco protegido. Não reabra o banco: corrija o problema seguindo a tabela acima.
