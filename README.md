# The3dig ERP

ERP de vendas, estoque, compras e lojas da The3dig: vendeu em uma loja, baixa em todas.

**Módulos:** Painel com pendências e avisos das lojas · Controle (quem está fazendo o quê, o que fazer e o que já está perfeito em cada loja) ·
Vendas (expedição, lista de separação, devolução) ·
Produtos & Estoque (histórico, kits, fotos, ficha) · Subida em lote (planilha + fotos) ·
Compras (XML da NF-e, custo médio, reposição) · Clientes · Lojas · Anúncios ·
Simulação de preço · Caixa · Relatórios · busca rápida com Ctrl+K.

Roda no navegador e pode ser instalado no celular. O banco e o servidor ficam no Supabase.

## Arquitetura

```
Navegador (GitHub Pages)              Supabase
├─ index.html + assets/js   ──login──▶ Auth (e-mail e senha)
│   store.js        cópia local        Postgres + RLS (só quem está em erp_members)
│   supabase-sync   envia/recebe  ──▶   products, sales, stock_movements, marketplace_listings…
│                                       motor de estoque (gatilhos e funções)
│   integrations    pede ações    ──▶  Edge Function "lojas" ──▶ API de cada loja
│   alerts          aviso no celular         ▲            └────▶ aviso no celular
└─ sw.js            funciona offline         └── a loja avisa do pedido; o banco acorda a cada minuto
```

- **O estoque é do banco.** O aparelho só manda movimentos ("saíram 2", "contei 5"); quem soma é o
  Postgres. Dois aparelhos e uma loja vendendo juntos não se atropelam.
- **Segurança:** só entra quem tem login **e** está em `public.erp_members`. A chave `publishable` em
  `assets/js/config.js` é pública por natureza.
- **Segredos** (chaves e acessos das lojas) existem só no servidor. Nunca coloque segredos no
  front-end nem no repositório.

## Rodar localmente

```bash
npm run serve        # http://127.0.0.1:8765
npm test             # regras de negócio, sincronização e servidor das lojas
npm run check        # sintaxe, versão, cache offline e varredura de segredos
```

O motor do banco tem o próprio teste, `supabase/tests/motor_de_estoque.sql`: rode dentro de
`begin; … rollback;` e nada fica gravado.

## Publicar uma versão

```bash
npm run version:bump -- 3.0.1   # atualiza index.html, sw.js, manifest, config e package.json
npm run check && npm test
```

O GitHub Actions roda as verificações em todo envio. O GitHub Pages publica a `main` em 1 minuto.

## Documentação

- [docs/IMPLANTACAO.md](docs/IMPLANTACAO.md): colocar a versão no ar, na ordem certa.
- [docs/INTEGRACOES.md](docs/INTEGRACOES.md): como cada loja é ligada e o que fazer se der erro.
- [docs/CONCORRENTES.md](docs/CONCORRENTES.md): o que copiamos do Bling e o que falta.
- `supabase/schema.sql` + `supabase/migrations/`: estrutura do banco.
