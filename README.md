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

## Senha de acesso

- O app abre bloqueado em uma tela de senha (`assets/js/auth.js`).
- Senha padrão inicial: `the3dig` — troque em **Importar/Configurações → Segurança**.
- A sessão fica salva por 30 dias no dispositivo; o botão de cadeado no rodapé lateral bloqueia novamente.
- A verificação é feita no cliente (hash SHA-256 no localStorage) e serve como barreira de acesso à interface, não como segurança do banco. A proteção dos dados continua sendo RLS + chave pública do Supabase.

## Atualização do app instalado (PWA)

- `sw.js` usa rede primeiro (network-first) com fallback de cache offline.
- A cada 60s, ao voltar para a aba e na abertura, o app procura um Service Worker novo; quando existe, aparece o botão **Atualizar agora**.
- Sempre que publicar uma versão, atualize `?v=` no `index.html`, `manifest.webmanifest` e `CACHE_NAME` no `sw.js` juntos (inclusive o `?v=` do CSS).
