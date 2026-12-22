/* The3dig ERP — configuração pública.
 * A chave "publishable" do Supabase foi feita para ficar no navegador:
 * quem protege os dados é o login + Row Level Security (ver supabase/migrations).
 * NUNCA coloque aqui service_role, Client Secret de marketplace ou tokens. */
window.ERP_CONFIG = Object.freeze({
  version: '2.3.0',
  supabaseUrl: 'https://rwjheemokriawyxzkinj.supabase.co',
  supabasePublishableKey: 'sb_publishable_Cgr9KqaM9VaRBYnzRc42qw_JNY4vXVj'
});
