/* The3dig ERP — leitura do XML da NF-e de compra (sem dependências; funciona no navegador e no Node).
 * Lê o que importa para dar entrada no estoque: emitente, número, chave, itens e frete. */
(function () {
  'use strict';

  function decode(text) {
    return String(text || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&amp;/g, '&')
      .trim();
  }

  // Aceita tags com ou sem prefixo de namespace (<nfe:xProd> ou <xProd>).
  function block(xml, name) {
    const re = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`);
    const m = re.exec(xml);
    return m ? m[1] : '';
  }

  function blocks(xml, name) {
    const re = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'g');
    const out = [];
    let m;
    while ((m = re.exec(xml))) out.push({ attrs: m[1] || '', body: m[2] });
    return out;
  }

  const value = (xml, name) => decode(block(xml, name));
  const num = (xml, name) => {
    const n = Number(value(xml, name));
    return Number.isFinite(n) ? n : 0;
  };
  const round2 = (n) => Math.sign(n) * Math.round(Number((Math.abs(Number(n) || 0) * 100).toPrecision(13))) / 100 || 0;

  function parse(xmlText) {
    const xml = String(xmlText || '');
    if (!/<(?:\w+:)?infNFe[\s>]/.test(xml)) {
      throw new Error('Este arquivo não parece ser o XML de uma NF-e.');
    }
    const inf = blocks(xml, 'infNFe')[0];
    const idMatch = /Id\s*=\s*"NFe(\d{44})"/.exec(inf.attrs);
    const ide = block(inf.body, 'ide');
    const emit = block(inf.body, 'emit');
    const tot = block(block(inf.body, 'total'), 'ICMSTot');
    const warnings = [];

    const items = blocks(inf.body, 'det').map((det, index) => {
      const prod = block(det.body, 'prod');
      const rawQty = num(prod, 'qCom');
      const gross = num(prod, 'vProd');
      const discount = num(prod, 'vDesc');
      const qty = Math.max(1, Math.round(rawQty));
      if (Math.abs(rawQty - qty) > 1e-6) {
        warnings.push(`Item ${index + 1} (${value(prod, 'xProd')}): quantidade ${rawQty} ${value(prod, 'uCom')} arredondada para ${qty}.`);
      }
      // Custo unitário líquido de desconto; IPI/ST do item entram no custo (não são recuperáveis para MEI/Simples).
      const imposto = block(det.body, 'imposto');
      const ipi = num(block(imposto, 'IPI'), 'vIPI');
      const st = num(block(imposto, 'ICMS'), 'vICMSST');
      const totalItem = gross - discount + ipi + st;
      return {
        supplierCode: value(prod, 'cProd'),
        ean: /^\d{8,14}$/.test(value(prod, 'cEAN')) ? value(prod, 'cEAN') : '',
        name: value(prod, 'xProd'),
        unit: value(prod, 'uCom'),
        qty,
        unitCost: round2(totalItem / qty)
      };
    }).filter((item) => item.name);

    if (!items.length) throw new Error('Nenhum item encontrado no XML.');

    return {
      key: idMatch ? idMatch[1] : '',
      number: value(ide, 'nNF'),
      series: value(ide, 'serie'),
      issuedAt: value(ide, 'dhEmi') || value(ide, 'dEmi'),
      supplier: {
        name: value(emit, 'xFant') || value(emit, 'xNome'),
        legalName: value(emit, 'xNome'),
        doc: value(emit, 'CNPJ') || value(emit, 'CPF')
      },
      freight: round2(num(tot, 'vFrete') + num(tot, 'vSeg') + num(tot, 'vOutro')),
      total: round2(num(tot, 'vNF')),
      items,
      warnings
    };
  }

  const api = { parse };
  if (typeof window !== 'undefined') {
    window.ERP = window.ERP || {};
    window.ERP.NFe = api;
  }
})();
