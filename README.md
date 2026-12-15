# The3dig ERP

ERP browser-only para vendas, estoque, marketplaces e precificação.

## Executar

- Servidor local: `python3 -m http.server 8765 --bind 127.0.0.1`
- Abrir: `http://127.0.0.1:8765/`
- Também pode abrir `index.html` diretamente para uso local.

## Recursos

- Produtos e estoque
- Piso mínimo de margem líquida
- Precificação por concorrência e canais
- Supabase como banco central
- Importação CSV/TSV e backup JSON
- PWA para instalação no navegador

## Segurança

Não coloque `service_role`, senhas do banco ou tokens privados no frontend.
Use apenas a chave pública/publishable no navegador e configure RLS no Supabase.
