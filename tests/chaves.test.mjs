import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBrowser } from './helpers/browser.mjs';
import { openApp } from './helpers/app.mjs';

/** Chave inventada, do tamanho pedido. */
const key = (size) => 'aB3-_xYz9'.repeat(50).slice(0, size);
const PASSWORD = 'Senha2026abc'; // inventada
const hex = (size) => '0a1b2c3d4e5f6789'.repeat(10).slice(0, size);

function integrations(fetch) {
  const { window, load } = makeBrowser({ fetch });
  load('assets/js/integrations.js');
  return window.ERP.Integrations;
}

test('chave: a que a loja entrega é aceita', () => {
  const { checkKey } = integrations();
  [
    ['magalu', 'client_id', key(43), '43 letras, tamanho certo'],
    ['magalu', 'client_secret', `  ${key(43)}\n`, '43 letras, tamanho certo'],
    ['mercadolivre', 'client_id', '1234567890123456', '16 números, parece certo'],
    ['mercadolivre', 'client_secret', hex(32), '32 letras, tamanho certo'],
    ['shopee', 'partner_id', '2001234', '7 números, parece certo'],
    ['shopee', 'partner_id', '7', '1 número, parece certo'],
    ['shopee', 'partner_key', hex(40), '40 letras, parece certo'],
    ['shopee', 'partner_key', `shpk${hex(64)}`, '68 letras, parece certo'],
    ['amazon', 'client_id', `amzn1.application-oa2-client.${hex(32)}`, '61 letras, parece certo'],
    ['amazon', 'client_secret', hex(64), '64 letras, parece certo'],
    ['amazon', 'client_secret', `amzn1.oa2-cs.v1.${hex(64)}`, '80 letras, parece certo'],
    ['amazon', 'refresh_token', `Atzr|${key(300)}`, '305 letras, parece certo'],
    ['amazon', 'seller_id', 'A2EXEMPLO1234', '13 letras, parece certo']
  ].forEach(([channel, name, text, said]) => {
    const { tone, text: note } = checkKey(channel, name, text);
    assert.deepEqual([tone, note], ['good', said], `${channel} ${name}`);
  });
});

test('chave: senha, pedaço e texto com espaço ou @ são recusados, dizendo só a quantidade', () => {
  const { checkKey } = integrations();
  const MARKS = 'Tem espaço ou @ no meio, e chave de loja não tem. Cole só a chave que a loja mostrou.';
  [
    ['magalu', 'client_secret', PASSWORD, 'Vieram 12 letras, e a chave do Magalu tem 43. Parece uma senha: cole a chave que a loja mostrou.'],
    ['magalu', 'client_id', 'x', 'Veio 1 letra, e a chave do Magalu tem 43. Parece uma senha: cole a chave que a loja mostrou.'],
    ['magalu', 'client_id', key(21), 'Vieram 21 letras, e a chave do Magalu tem 43. Parece uma senha: cole a chave que a loja mostrou.'],
    ['magalu', 'client_id', key(22), 'Vieram 22 letras, e a chave do Magalu tem 43. Veio cortada: copie a chave inteira.'],
    ['magalu', 'client_secret', key(42), 'Vieram 42 letras, e a chave do Magalu tem 43. Veio cortada: copie a chave inteira.'],
    ['mercadolivre', 'client_secret', key(31), 'Vieram 31 letras, e a chave do Mercado Livre tem 32. Veio cortada: copie a chave inteira.'],
    ['shopee', 'partner_key', PASSWORD, 'Vieram 12 letras, e a chave da Shopee tem pelo menos 40. Parece uma senha: cole a chave que a loja mostrou.'],
    ['shopee', 'partner_key', key(39), 'Vieram 39 letras, e a chave da Shopee tem pelo menos 40. Veio cortada: copie a chave inteira.'],
    ['amazon', 'client_id', PASSWORD, 'Vieram 12 letras, e a chave da Amazon tem pelo menos 40. Parece uma senha: cole a chave que a loja mostrou.'],
    ['amazon', 'refresh_token', PASSWORD, 'Vieram 12 letras, e a chave da Amazon tem pelo menos 40. Parece uma senha: cole a chave que a loja mostrou.'],
    ['amazon', 'client_secret', key(39), 'Vieram 39 letras, e a chave da Amazon tem pelo menos 40. Veio cortada: copie a chave inteira.'],
    ['amazon', 'seller_id', key(9), 'Vieram 9 letras, e a chave da Amazon tem pelo menos 10. Veio cortada: copie a chave inteira.'],
    ['mercadolivre', 'client_id', PASSWORD, 'Vieram 12 letras, e aqui vai só número. Cole o ID do aplicativo que a loja mostrou.'],
    ['shopee', 'partner_id', PASSWORD, 'Vieram 12 letras, e aqui vai só número. Cole o Partner ID que a loja mostrou.'],
    ['magalu', 'client_secret', `${key(20)} ${key(22)}`, MARKS],
    ['shopee', 'partner_key', `${key(40)}@${key(5)}`, MARKS],
    ['amazon', 'client_id', `amzn1.oa2-cs.v1.${hex(64)}`, 'O Client ID (LWA) da Amazon começa com “amzn1.application-oa2-client.”. Confira se copiou o campo certo.'],
    ['amazon', 'refresh_token', key(300), 'O Refresh Token da Amazon começa com “Atzr|”. Confira se copiou o campo certo.'],
    ['magalu', 'client_id', '   ', 'Falta colar a chave.']
  ].forEach(([channel, name, text, said]) => {
    const { tone, text: note } = checkKey(channel, name, text);
    assert.deepEqual([tone, note], ['bad', said], `${channel} ${name}`);
  });
});

test('chave: maior do que a conhecida avisa, mas é guardada (a loja pode mudar o formato)', () => {
  const { checkKey } = integrations();
  const { tone, text } = checkKey('magalu', 'client_secret', key(86));
  assert.deepEqual([tone, text], ['warn', 'Vieram 86 letras, e a chave do Magalu tem 43. Confira se copiou só a chave.']);
});

test('chave: o que não é chave não sai do aparelho', async () => {
  const asked = [];
  const { saveKeys } = integrations(async (url, { body }) => { asked.push(JSON.parse(body)); return { ok: true, status: 200, json: async () => ({}) }; });
  await assert.rejects(() => saveKeys('magalu', { client_id: key(43), client_secret: PASSWORD }), /Vieram 12 letras/);
  assert.equal(asked.length, 0);
  await saveKeys('magalu', { client_id: key(43), client_secret: key(86) });
  assert.deepEqual(asked, [{ action: 'keys', channel: 'magalu', keys: { client_id: key(43), client_secret: key(86) } }, { action: 'status' }]);
});

/** Lojas → a janela de uma loja, com o servidor das lojas de mentira. saved: o nome das chaves que cada loja já tem lá. */
async function shop(saved = {}) {
  const sent = [];
  const toasts = [];
  const drawn = { html: '', inputs: [], button: null, cursor: '' };
  const server = { error: '' };
  const app = openApp(makeBrowser, ({ window, node, load }) => {
    load('assets/js/integrations.js');
    window.fetch = async (url, { body }) => {
      const { action, channel, keys } = JSON.parse(body);
      if (action === 'keys') {
        sent.push(keys);
        if (server.error) return { ok: false, status: 500, json: async () => ({ error: server.error }) };
        saved[channel] = [...(saved[channel] || []), ...Object.keys(keys)];
      }
      return { ok: true, status: 200, json: async () => ({ channels: Object.fromEntries(Object.entries(saved).map(([id, names]) => [id, { saved: names, ready: names.length > 1 }])) }) };
    };
    window.ERP.Toast = { success: (...said) => toasts.push(said.join(' | ')), danger: (...said) => toasts.push(said.slice(0, 2).join(' | ')) };
    const dialog = node('marketDialog');
    Object.assign(dialog, { open: false, showModal: () => { dialog.open = true; }, close: () => { dialog.open = false; } });
    const draw = (html) => {
      const fold = html.indexOf('<details');
      const closestAt = (at) => (asked) => (asked === 'details' && fold >= 0 && at > fold ? {} : null);
      const inputs = Array.from(html.matchAll(/<input ([^>]*data-market-key="(\w+)"[^>]*)>\s*<small class="key-note"[^>]*><\/small>/g), ({ 1: tag, 2: name, index }) => {
        const input = {
          tag, name, value: '', invalid: false, dataset: { marketKey: name }, closest: closestAt(index),
          classList: { toggle: (label, on) => { if (label === 'is-invalid') input.invalid = on; } },
          // Janela fechada não recebe o cursor.
          focus: () => { if (dialog.open) drawn.cursor = name; },
          nextElementSibling: { className: '', textContent: '', inView: '', scrollIntoView({ block }) { this.inView = `${block}: ${this.textContent}`; } }
        };
        return input;
      });
      const found = /data-market-keys="(\w+)"/.exec(html);
      const button = found && { dataset: { marketKeys: found[1] }, disabled: false, innerHTML: '', isConnected: true, classList: { add() {}, remove() {} }, closest: closestAt(found.index) };
      Object.assign(drawn, { html, inputs, button, cursor: '' });
    };
    const box = node('marketConnectBox');
    Object.defineProperty(box, 'innerHTML', { configurable: true, get: () => drawn.html, set: draw });
    box.querySelectorAll = (selector) => (selector === '[data-market-key]' ? drawn.inputs : []);
    box.querySelector = (selector) => (selector === '[data-market-keys]' ? drawn.button : null);
  });
  app.window.ERP.Auth = { getAccessToken: async () => 'token' };
  await app.window.ERP.Integrations.loadStatus();
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  const notes = () => drawn.inputs.map((input) => input.nextElementSibling);
  return {
    sent, toasts, drawn, server, settle, node: app.node, dialog: app.node('marketDialog'),
    open: (id) => app.touch('[data-market-open]', { dataset: { marketOpen: id } }),
    paste: (name, text) => {
      const input = drawn.inputs.find((one) => one.name === name);
      input.value = text;
      app.node('marketForm').fire('input', input);
    },
    save: () => { app.touch('[data-market-keys]', drawn.button); return settle(); },
    /** Enter num campo, ou o botão Salvar de baixo: o navegador manda o formulário nos dois. */
    enter: () => { app.node('marketForm').fire('submit'); return settle(); },
    says: () => notes().map((note) => note.textContent),
    looks: () => notes().map((note, at) => `${note.className.replace('key-note is-', '')}${drawn.inputs[at].invalid ? ' com borda' : ''}`),
    inView: () => notes().map((note) => note.inView === `nearest: ${note.textContent}`)
  };
}

test('o campo da chave não parece senha para o navegador, e as letras ficam escondidas', async () => {
  const s = await shop();
  ['mercadolivre', 'magalu', 'shopee', 'amazon'].forEach((id) => {
    s.open(id);
    assert.ok(s.drawn.inputs.length >= 2, id);
    s.drawn.inputs.forEach(({ tag }) => {
      ['type="text"', 'class="key-input"', 'autocomplete="off"', 'spellcheck="false"', 'data-1p-ignore', 'data-lpignore="true"', 'data-bwignore="true"', 'data-form-type="other"']
        .forEach((part) => assert.ok(` ${tag} `.includes(` ${part} `), `${id}: falta ${part}`));
      assert.doesNotMatch(tag, /password|senha| name=| id=/i);
    });
  });
  const css = readFileSync(new URL('../assets/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.field \.key-input \{ -webkit-text-security: disc; \}/);
  assert.match(css, /\.field \.key-input::placeholder \{ -webkit-text-security: none; \}/);
  assert.match(css, /@supports not \(-webkit-text-security: disc\) \{\s*\.field \.key-input, \.field \.key-input::selection \{ color: transparent; \}/);
});

test('abriu a janela: o cursor já está no primeiro campo que falta', async () => {
  const s = await shop({ mercadolivre: ['client_id'], shopee: ['partner_id', 'partner_key'] });
  s.open('magalu');
  assert.deepEqual([s.drawn.inputs.map((input) => input.name), s.drawn.cursor], [['client_id', 'client_secret'], 'client_id']);
  s.dialog.close();
  s.open('mercadolivre');
  assert.deepEqual([s.drawn.inputs.map((input) => input.name), s.drawn.cursor], [['client_secret'], 'client_secret']);
  s.dialog.close();
  s.open('shopee');
  assert.deepEqual([s.drawn.inputs.length, s.drawn.cursor], [2, ''], 'em "Trocar a chave" só a pessoa sabe qual vai trocar');
});

test('colou a senha no lugar da chave: avisa embaixo do campo e não guarda; com a chave certa, guarda', async () => {
  const s = await shop();
  s.open('magalu');
  s.paste('client_id', key(43));
  s.paste('client_secret', PASSWORD);
  const warning = 'Vieram 12 letras, e a chave do Magalu tem 43. Parece uma senha: cole a chave que a loja mostrou.';
  assert.deepEqual([s.says(), s.looks(), s.inView()], [['43 letras, tamanho certo', warning], ['good', 'bad com borda'], [true, true]]);

  await s.save();
  assert.deepEqual([s.sent, s.toasts, s.drawn.cursor], [[], [], 'client_secret']);
  assert.deepEqual([s.says(), s.inView()], [['43 letras, tamanho certo', `Não guardei. ${warning}`], [true, true]]);

  s.paste('client_secret', '');
  assert.deepEqual([s.says()[1], s.looks()[1]], ['', 'bad'], 'apagar não é erro');
  s.paste('client_secret', ` ${key(43)} `);
  assert.deepEqual([s.says()[1], s.looks()[1]], ['43 letras, tamanho certo', 'good']);
  await s.save();
  assert.deepEqual(s.sent, [{ client_id: key(43), client_secret: key(43) }]);
  assert.deepEqual(s.toasts, ['Chave guardada | Agora é só conectar a loja.']);
  assert.equal(s.node('marketDialogSub').textContent, 'Falta só você autorizar com a conta da loja.');
  assert.match(s.drawn.html, /Conectar com Magalu/);
});

test('faltou colar uma: diz em qual campo, sem perguntar ao servidor', async () => {
  const s = await shop();
  s.open('magalu');
  await s.save();
  assert.deepEqual([s.says(), s.drawn.cursor], [['Não guardei. Falta colar a chave.', 'Não guardei. Falta colar a chave.'], 'client_id']);
  s.paste('client_id', key(43));
  await s.save();
  assert.deepEqual([s.says(), s.drawn.cursor, s.sent], [['43 letras, tamanho certo', 'Não guardei. Falta colar a chave.'], 'client_secret', []]);
});

test('trocar a chave: a que ficou vazia continua como está', async () => {
  const s = await shop({ magalu: ['client_id', 'client_secret'] });
  s.open('magalu');
  await s.save();
  assert.deepEqual(s.sent, [], 'sem colar nada não há o que trocar');
  s.paste('client_secret', key(43));
  await s.save();
  assert.deepEqual(s.sent, [{ client_secret: key(43) }]);
});

test('Enter ou Salvar com a chave colada guarda a chave, sem fechar a janela nem desfazer a taxa', async () => {
  const s = await shop();
  s.open('magalu');
  s.node('marketCommission').value = '11,1';
  s.paste('client_id', key(43));
  s.paste('client_secret', PASSWORD);
  await s.enter();
  assert.deepEqual([s.sent, s.dialog.open, s.drawn.cursor], [[], true, 'client_secret']);

  s.paste('client_secret', key(43));
  const first = s.enter(); // dois toques seguidos: o segundo encontra o botão ocupado
  await Promise.all([first, s.enter()]);
  assert.deepEqual([s.sent.length, s.dialog.open, s.node('marketCommission').value], [1, true, '11,1']);

  await s.enter();
  assert.equal(s.dialog.open, false, 'sem chave colada, Salvar continua salvando a loja e fechando');
});

test('abriu outra loja enquanto a chave era guardada: a janela fica na loja que está aberta', async () => {
  const s = await shop();
  s.open('magalu');
  s.paste('client_id', key(43));
  s.paste('client_secret', key(43));
  const saving = s.save();
  s.dialog.close();
  s.open('shopee');
  await saving;
  assert.deepEqual([s.sent.length, s.toasts.length, s.drawn.inputs.map((input) => input.name)], [1, 1, ['partner_id', 'partner_key']]);
});

test('o servidor recusou: avisa por cima da janela, e o que foi colado continua no campo', async () => {
  const s = await shop();
  s.open('magalu');
  s.server.error = 'Entre no ERP de novo.';
  s.paste('client_id', key(43));
  s.paste('client_secret', key(43));
  await s.save();
  assert.deepEqual(s.toasts, ['A chave não foi guardada | Entre no ERP de novo.']);
  assert.deepEqual(s.drawn.inputs.map((input) => input.value.length), [43, 43]);
});
