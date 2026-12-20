# The3dig ERP

ERP de vendas, estoque, compras, clientes, caixa, marketplaces e precificação da The3dig.

**Módulos:** Painel com pendências · Vendas (expedição, lista de separação) ·
Produtos & Estoque (kardex) · Compras (pedido de compra, XML da NF-e, custo médio) ·
Clientes · Marketplaces (Mercado Livre via API oficial) · Simulação de preço ·
Caixa · Relatórios (DRE, lucro por canal, curva ABC, ruptura, estoque parado) ·
busca rápida com Ctrl+K.
Roda no navegador (PWA instalável), com o Supabase como banco central e
Edge Functions para as integrações oficiais com marketplaces.

## Arquitetura

```
Navegador (GitHub Pages)            Supabase
├─ index.html + assets/js  ──login──▶ Auth (e-mail e senha)
│   store.js        dados locais     Postgres + RLS (só membros de erp_members)
│   supabase-sync   envia/recebe ──▶ products, sales, cash_entries, marketplaces,
│                                     stock_movements, customers, suppliers, purchases
│   integrations    pede ações   ──▶ Edge Functions ml-auth / ml-sync / ml-webhook
│   auth.js         sessão                 └─▶ API oficial do Mercado Livre
```

- **Segurança:** o acesso aos dados é decidido pelo banco (Row Level Security).
  Só usuários logados **e** cadastrados em `public.erp_members` leem ou gravam.
  A chave `publishable` em `assets/js/config.js` é pública por natureza.
- **Segredos** (Client Secret e tokens do Mercado Livre, service role) existem só
  nas Edge Functions. Nunca coloque segredos no front-end nem no repositório.
- **Sincronização:** só linhas alteradas são enviadas; exclusões propagam; o banco
  é a fonte da verdade ao ler. Há uma trava contra exclusões em massa.

## Rodar localmente

```bash
npm run serve        # http://127.0.0.1:8765
npm test             # testes de regra de negócio, sincronização e Mercado Livre
npm run check        # sintaxe, versão, cache offline e varredura de segredos
```

## Publicar uma versão

```bash
npm run version:bump -- 2.1.1   # atualiza index.html, sw.js, manifest, config e package.json
npm run check && npm test
```

O GitHub Actions (`.github/workflows/ci.yml`) roda as verificações e os testes em
todo push e pull request, e verifica os tipos das Edge Functions.

## Documentação

- [docs/IMPLANTACAO.md](docs/IMPLANTACAO.md): passo a passo para colocar a versão no ar (e roteiro de teste).
- [docs/INTEGRACOES.md](docs/INTEGRACOES.md): conectar o Mercado Livre (app, segredos, deploy, webhook, agendamento).
- [docs/CONCORRENTES.md](docs/CONCORRENTES.md): comparação com Bling, Tiny e Omie e roteiro de funcionalidades.
- `supabase/schema.sql` + `supabase/migrations/`: estrutura do banco.
