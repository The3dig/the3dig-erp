# The3dig ERP × concorrentes (Bling, Tiny/Olist, Omie, UpSeller)

Levantamento feito a partir de material público (sites, blogs e páginas de apps dos
próprios fornecedores e comparativos). Nada de código, layout ou marca de terceiros foi
copiado: a lista abaixo é de **funcionalidades** que o mercado considera padrão, e cada
uma é implementada do nosso jeito.

Fontes principais: blog do Bling (funcionalidades, marketplaces, concorrentes), página do
ERP da Olist/Tiny na Shopify App Store, comparativos de ERPs para marketplace de 2026
(GoSmarter, SuperFrete, Omie).

## Onde estamos

Legenda: ✅ temos · 🟡 parcial · ⬜ falta

| Área | Funcionalidade | Bling / Tiny / Omie | The3dig |
|---|---|---|---|
| **Vendas** | Registrar venda manual (balcão, WhatsApp, redes sociais) | padrão | ✅ v2.1 |
| | Lista de pedidos com filtros e exportação | padrão | ✅ v2.1 |
| | Cancelamento com estorno de estoque | padrão | ✅ v2.1 |
| | Status de expedição (novo → separado → enviado → entregue), em lote | padrão | ✅ v2.2 |
| | Lista de separação (picking) impressa | padrão | ✅ v2.2 (etiquetas: ⬜) |
| | Cadastro de clientes / histórico, recompra e inativos | padrão | ✅ v2.2 |
| | PDV para loja física | Bling, Tiny | ⬜ |
| **Marketplaces** | Pedidos do Mercado Livre entram sozinhos e baixam estoque | padrão | ✅ v2.1 |
| | Estoque e preço do ERP enviados aos anúncios | padrão | ✅ v2.1 (ML) |
| | Shopee, Amazon, Magalu, Shein, TikTok | Bling, Tiny | ⬜ (estrutura pronta) |
| | Publicar anúncio em vários canais de uma vez | Bling, Tiny | ⬜ |
| | Conciliação dos repasses do marketplace | Tiny, Omie | ⬜ |
| **Estoque** | Estoque mínimo e alerta | padrão | ✅ |
| | Previsão de ruptura e sugestão de compra | Tiny, Omie (relatórios) | ✅ v2.1 |
| | Histórico de movimentações (kardex) e ajuste com motivo | padrão | ✅ v2.2 |
| | Kits / composição de produtos | Bling, Tiny | ⬜ |
| | Variações (cor, tamanho) | padrão | 🟡 só no ML |
| | Vários depósitos | Bling, Tiny | ⬜ |
| **Compras** | Fornecedores e pedido de compra (impressão/PDF) | padrão | ✅ v2.2 |
| | Importar XML da nota de compra (entrada de estoque + custo médio) | padrão | ✅ v2.2 |
| | Pedido de compra gerado pela sugestão de reposição | Tiny, Omie | ✅ v2.2 |
| **Precificação** | Preço por canal com taxas e margem | Bling (básico) | ✅ (nosso ponto forte) |
| | Simulação de lucro e concorrência | raro | ✅ (diferencial) |
| **Financeiro** | Caixa, contas a pagar e a receber | padrão | ✅ |
| | Lucro por canal e por período | padrão | ✅ v2.1 |
| | DRE gerencial | Omie, Tiny | ✅ v2.2 |
| | Conciliação bancária (OFX) | Omie, Tiny | ⬜ |
| | Boletos e Pix de cobrança | Bling, Omie | ⬜ |
| **Fiscal** | Emissão de NF-e / NFC-e | padrão | ⬜ (exige certificado A1 + API fiscal) |
| **Relatórios** | Curva ABC | padrão | ✅ v2.1 |
| | Estoque parado (capital imobilizado) | Tiny, Omie | ✅ v2.1 |
| | Comparação com período anterior | padrão | ✅ v2.1 |
| **Plataforma** | Usuários com login e permissões | padrão | 🟡 login sim, perfis não |
| | Log de auditoria | Omie | 🟡 integrações e estoque (kardex) |
| | Busca global (Ctrl+K) e painel de pendências | Bling, Tiny | ✅ v2.2 |
| | App no celular | padrão | ✅ PWA instalável |
| | Funciona offline | raro | ✅ (diferencial) |

## Roteiro sugerido depois do lançamento

Feitos na v2.2: expedição + lista de separação, kardex, compras com XML da NF-e,
clientes, DRE, busca global e pendências. Próximos, por impacto:

1. **Shopee** (3–5 dias, depende da aprovação na Shopee Open Platform). Segundo canal mais usado.
2. **Emissão de NF-e** (4–6 dias, via API fiscal como Focus NFe, NFE.io ou PlugNotas; exige certificado A1). Obrigatório para escalar com CNPJ.
3. **Etiquetas de envio e status do Mercado Envios** puxado do ML para a expedição (2 dias).
4. **Conciliação dos repasses do marketplace** (2–3 dias).
5. **Kits e variações próprias** (2–3 dias).
6. **Perfis de usuário (dono, operador, expedição)** (1–2 dias).
7. **Conciliação bancária por OFX** (2 dias).

## Diferenciais para manter

O que os grandes não fazem bem e o The3dig já faz: precificação por canal com margem
mínima e simulação contra concorrentes, interface rápida que funciona offline e custo
zero de licença. Vale manter esse foco em **lucro real por venda**, e não só em faturamento.
