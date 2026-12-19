#!/usr/bin/env node
// Verificações rápidas antes de publicar (também rodam no GitHub Actions).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

let failed = false;
const fail = (msg) => { console.error(`✗ ${msg}`); failed = true; };
const ok = (msg) => console.log(`✓ ${msg}`);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['.git', 'node_modules'].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}
const files = walk('.');

// 1. Sintaxe dos scripts do navegador
for (const file of files.filter((f) => f.startsWith('assets/js/') && f.endsWith('.js'))) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    fail(`sintaxe em ${file}: ${error.stderr}`);
  }
}
ok('sintaxe dos scripts');

// 2. Versão igual em todos os arquivos
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const html = readFileSync('index.html', 'utf8');
const sw = readFileSync('sw.js', 'utf8');
const manifest = readFileSync('manifest.webmanifest', 'utf8');
const config = readFileSync('assets/js/config.js', 'utf8');
const found = new Set([
  ...[...html.matchAll(/\?v=(\d+\.\d+\.\d+)/g)].map((m) => m[1]),
  ...[...manifest.matchAll(/\?v=(\d+\.\d+\.\d+)/g)].map((m) => m[1]),
  (sw.match(/the3dig-erp-v(\d+\.\d+\.\d+)/) || [])[1],
  (config.match(/version: '(\d+\.\d+\.\d+)'/) || [])[1],
  (html.match(/class="sidebar-version">v(\d+\.\d+\.\d+)/) || [])[1]
]);
if (found.size !== 1 || !found.has(version)) fail(`versões diferentes: ${[...found].join(', ')} (package.json: ${version}). Use npm run version:bump`);
else ok(`versão ${version} consistente`);

// 3. Todo arquivo do cache offline existe
const shell = [...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]).filter(Boolean);
for (const path of shell) {
  try { statSync(path); } catch (_) { fail(`sw.js referencia arquivo inexistente: ${path}`); }
}
ok('arquivos do cache offline');

// 4. Nenhum segredo no repositório
const secretPatterns = [
  [/service_role/i, 'chave service_role'],
  [/sb_secret_[A-Za-z0-9_-]{10,}/, 'chave secreta do Supabase'],
  [/eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, 'JWT'],
  [/APP_USR-\d{6,}/, 'token do Mercado Livre'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'chave privada']
];
const scanned = files.filter((f) => /\.(js|mjs|ts|html|json|sql|md|toml|gs|yml)$/.test(f) && !f.startsWith('assets/vendor/') && f !== 'scripts/check.mjs');
for (const file of scanned) {
  const text = readFileSync(file, 'utf8');
  for (const [pattern, label] of secretPatterns) {
    // Menções em documentação/comentário sobre NÃO usar a chave são permitidas.
    const lines = text.split('\n').filter((l) => pattern.test(l) && !/nunca|não coloque|never|SUPABASE_SERVICE_ROLE_KEY|service role:|só existe no servidor/i.test(l));
    if (lines.length) fail(`possível ${label} em ${file}`);
  }
}
ok('varredura de segredos');

// 5. Custos de compra não podem voltar para o código público
if (files.some((f) => /catalog-.*\.js$/.test(f))) fail('catálogo com custos encontrado em assets/js (deve ficar só no banco)');
else ok('sem catálogo de custos no código');

process.exit(failed ? 1 : 0);
