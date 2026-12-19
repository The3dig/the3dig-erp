#!/usr/bin/env node
// Atualiza a versão em todos os lugares de uma vez: node scripts/bump-version.mjs 2.1.1
import { readFileSync, writeFileSync } from 'node:fs';

const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next || '')) {
  console.error('Uso: node scripts/bump-version.mjs X.Y.Z');
  process.exit(1);
}

const edits = [
  ['index.html', [[/\?v=\d+\.\d+\.\d+/g, `?v=${next}`], [/(class="sidebar-version">v)\d+\.\d+\.\d+/, `$1${next}`]]],
  ['manifest.webmanifest', [[/\?v=\d+\.\d+\.\d+/g, `?v=${next}`]]],
  ['sw.js', [[/the3dig-erp-v\d+\.\d+\.\d+/, `the3dig-erp-v${next}`]]],
  ['assets/js/config.js', [[/version: '\d+\.\d+\.\d+'/, `version: '${next}'`]]],
  ['package.json', [[/"version": "\d+\.\d+\.\d+"/, `"version": "${next}"`]]]
];

for (const [file, rules] of edits) {
  let text = readFileSync(file, 'utf8');
  for (const [pattern, replacement] of rules) text = text.replace(pattern, replacement);
  writeFileSync(file, text);
  console.log(`✓ ${file}`);
}
console.log(`Versão ${next}. Rode "npm run check" antes de publicar.`);
