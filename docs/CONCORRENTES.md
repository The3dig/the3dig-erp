# The3dig ERP × Bling, Tiny/Olist, Omie, UpSeller

Levantamento em material público dos próprios fornecedores (dezembro de 2026). Nada de código,
layout ou marca foi copiado: a lista é de **regras e funcionalidades**, feitas do nosso jeito.

## O que copiamos do jeito do Bling

| Regra | Aqui |
|---|---|
| Pedido segura a peça assim que nasce | baixa quando o pagamento é aprovado; não pago fica só anotado |
| Estoque baixado uma vez por pedido | sim, pelo número do pedido ou do carrinho |
| Cancelou, volta | sim; se já tinha sido enviado, pergunta antes |
| Histórico que ninguém apaga (entrada, saída, balanço) | sim, com motivo e saldo antes/depois |
| Kit vale o que der para montar com as peças | sim, calculado na hora |
| Anúncio guarda o número da loja e o SKU | sim |
| Anúncio sem produto e venda com SKU desconhecido ficam em uma fila | sim, com sugestão de produto parecido |
| Toda mudança vai para todas as lojas | sim, em segundos |
| Aviso repetido ou fora de ordem é ignorado | sim |
| Fila de erros à vista | sim, em Anúncios |

## O que temos a mais

- Conferência automática dos anúncios de hora em hora: quantidade mexida direto na loja é corrigida.
- Reserva e teto por loja.
- Alerta "vendeu sem ter" na tela e no celular.
- Subida de planilha + pasta de fotos de uma vez, casando foto e produto pelo código.
- Lucro real por venda (tarifa, frete e custo), simulação de preço e preço por loja.
- Funciona sem internet e não tem mensalidade.

## O que falta

| Área | Funcionalidade | Comentário |
|---|---|---|
| Lojas | Shopee, Magalu, Amazon | o servidor está pronto; falta o tradutor de cada uma e a liberação da loja |
| Lojas | TikTok Shop | só com gerente de conta |
| Lojas | Publicar anúncio novo pelo ERP | hoje o ERP corrige quantidade e preço dos que existem |
| Vendas | Etiqueta de envio dentro do ERP | hoje se imprime na loja |
| Financeiro | Conferir repasse das lojas; extrato do banco (OFX) | |
| Fiscal | Emitir NF-e | exige certificado A1; o MEI emite pelo site do governo |
| Produtos | Variações (cor, tamanho) | hoje cada uma é um SKU |
| Usuários | Perfis (dono, expedição) | |

Fora do plano: várias empresas, produção, caixa de loja física, boletos, comissão de vendedor,
controle por lote e vários depósitos.
