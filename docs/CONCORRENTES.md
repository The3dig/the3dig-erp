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
| | Status do pedido (separação → faturado → enviado → entregue) | padrão | ⬜ |
| | Lista de separação (picking) e etiquetas de envio | padrão | ⬜ |
| | Cadastro de clientes / histórico de compras | padrão | 🟡 observação na venda |
| | PDV para loja física | Bling, Tiny | ⬜ |
| **Marketplaces** | Pedidos do Mercado Livre entram sozinhos e baixam estoque | padrão | ✅ v2.1 |
| | Estoque e preço do ERP enviados aos anúncios | padrão | ✅ v2.1 (ML) |
| | Shopee, Amazon, Magalu, Shein, TikTok | Bling, Tiny | ⬜ (estrutura pronta) |
| | Publicar anúncio em vários canais de uma vez | Bling, Tiny | ⬜ |
| | Conciliação dos repasses do marketplace | Tiny, Omie | ⬜ |
| **Estoque** | Estoque mínimo e alerta | padrão | ✅ |
| | Previsão de ruptura e sugestão de compra | Tiny, Omie (relatórios) | ✅ v2.1 |
| | Histórico de movimentações (kardex) | padrão | ⬜ |
| | Kits / composição de produtos | Bling, Tiny | ⬜ |
| | Variações (cor, tamanho) | padrão | 🟡 só no ML |
| | Vários depósitos | Bling, Tiny | ⬜ |
| **Compras** | Fornecedores e pedido de compra | padrão | ⬜ |
| | Importar XML da nota de compra (entrada de estoque + custo) | padrão | ⬜ |
| **Precificação** | Preço por canal com taxas e margem | Bling (básico) | ✅ (nosso ponto forte) |
| | Simulação de lucro e concorrência | raro | ✅ (diferencial) |
| **Financeiro** | Caixa, contas a pagar e a receber | padrão | ✅ |
| | Lucro por canal e por período | padrão | ✅ v2.1 |
| | DRE gerencial | Omie, Tiny | ⬜ |
| | Conciliação bancária (OFX) | Omie, Tiny | ⬜ |
| | Boletos e Pix de cobrança | Bling, Omie | ⬜ |
| **Fiscal** | Emissão de NF-e / NFC-e | padrão | ⬜ (exige certificado A1 + API fiscal) |
| **Relatórios** | Curva ABC | padrão | ✅ v2.1 |
| | Estoque parado (capital imobilizado) | Tiny, Omie | ✅ v2.1 |
| | Comparação com período anterior | padrão | ✅ v2.1 |
| **Plataforma** | Usuários com login e permissões | padrão | 🟡 login sim, perfis não |
| | Log de auditoria | Omie | 🟡 só integrações |
| | App no celular | padrão | ✅ PWA instalável |
| | Funciona offline | raro | ✅ (diferencial) |

## Roteiro sugerido depois do lançamento

Ordem por impacto para quem vende em marketplace, com esforço estimado:

1. **Status de pedido + lista de separação** (2–3 dias). É o fluxo diário de expedição.
2. **Histórico de movimentações de estoque (kardex)** (1–2 dias). Responde "quem mexeu nesse estoque".
3. **Compras: fornecedores, pedido de compra e importação do XML da NF** (3–4 dias). Fecha o ciclo com a sugestão de compra que já existe.
4. **Shopee** (3–5 dias, depende da aprovação na Shopee Open Platform). Segundo canal mais usado.
5. **Emissão de NF-e** (4–6 dias, via API fiscal como Focus NFe, NFE.io ou PlugNotas; exige certificado A1). Obrigatório para escalar com CNPJ.
6. **DRE gerencial e conciliação dos repasses** (3 dias).
7. **Kits e variações próprias** (2–3 dias).
8. **Perfis de usuário (dono, operador, expedição)** (1–2 dias).

## Diferenciais para manter

O que os grandes não fazem bem e o The3dig já faz: precificação por canal com margem
mínima e simulação contra concorrentes, interface rápida que funciona offline e custo
zero de licença. Vale manter esse foco em **lucro real por venda**, e não só em faturamento.
