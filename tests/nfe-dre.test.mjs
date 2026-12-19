import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load(files) {
  const window = {};
  const ctx = vm.createContext({ window, Date, Math, JSON, Number, String });
  files.forEach((f) => vm.runInContext(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), ctx));
  return window.ERP;
}
const plain = (v) => JSON.parse(JSON.stringify(v));

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe35261212345678000190550010000012341000012345" versao="4.00">
<ide><serie>1</serie><nNF>1234</nNF><dhEmi>2026-12-18T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>12345678000190</CNPJ><xNome>FORNECEDOR &amp; CIA LTDA</xNome><xFant>Fornecedor</xFant></emit>
<det nItem="1"><prod><cProd>AB-77</cProd><cEAN>7891234567895</cEAN><xProd>Pomada modeladora 120g</xProd><uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>8.50</vUnCom><vProd>85.00</vProd><vDesc>5.00</vDesc></prod>
<imposto><IPI><IPITrib><vIPI>2.00</vIPI></IPITrib></IPI></imposto></det>
<det nItem="2"><prod><cProd>ZZ-1</cProd><cEAN>SEM GTIN</cEAN><xProd>Pente</xProd><uCom>UN</uCom><qCom>2.5</qCom><vProd>10.00</vProd></prod><imposto></imposto></det>
<total><ICMSTot><vFrete>15.00</vFrete><vSeg>0</vSeg><vOutro>0</vOutro><vNF>107.00</vNF></ICMSTot></total>
</infNFe></NFe></nfeProc>`;

test('NF-e: lê emitente, chave, itens com desconto/IPI, frete e avisa quantidade fracionada', () => {
  const { NFe } = load(['assets/js/nfe.js']);
  const nf = plain(NFe.parse(XML));
  assert.equal(nf.key, '35261212345678000190550010000012341000012345');
  assert.equal(nf.number, '1234');
  assert.equal(nf.supplier.name, 'Fornecedor');
  assert.equal(nf.supplier.legalName, 'FORNECEDOR & CIA LTDA');
  assert.equal(nf.supplier.doc, '12345678000190');
  assert.equal(nf.freight, 15);
  assert.equal(nf.items.length, 2);
  assert.deepEqual(nf.items[0], { supplierCode: 'AB-77', ean: '7891234567895', name: 'Pomada modeladora 120g', unit: 'UN', qty: 10, unitCost: 8.2 });
  assert.equal(nf.items[1].qty, 3);
  assert.equal(nf.items[1].ean, '');
  assert.equal(nf.warnings.length, 1);
});

test('NF-e: arquivo que não é NF-e dá erro claro', () => {
  const { NFe } = load(['assets/js/nfe.js']);
  assert.throws(() => NFe.parse('<html></html>'), /não parece ser o XML de uma NF-e/);
});

test('DRE: receita − taxas − CMV − despesas (sem compra de estoque nem taxa de marketplace)', () => {
  const { Analytics } = load(['assets/js/analytics.js']);
  const at = '2026-12-10T12:00:00Z';
  const sales = [
    { at, status: 'paid', total: 200, profit: 100, items: [{ qty: 2, cost: 60, fees: 40, profit: 100 }] },
    { at, status: 'cancelled', total: 999, profit: 999, items: [{ qty: 1, cost: 1, fees: 1 }] }
  ];
  const cash = [
    { direction: 'out', status: 'realizado', amount: 30, category: 'Embalagem', entryDate: '2026-12-05' },
    { direction: 'out', status: 'realizado', amount: 10, category: 'Embalagem', entryDate: '2026-12-06' },
    { direction: 'out', status: 'realizado', amount: 500, category: 'Compra de estoque', entryDate: '2026-12-06' },
    { direction: 'out', status: 'previsto', amount: 70, category: 'Imposto', entryDate: '2026-12-07' },
    { direction: 'out', status: 'realizado', amount: 20, category: 'Imposto', entryDate: '2026-11-30' }
  ];
  const d = plain(Analytics.dre(sales, cash, '2026-12-01T00:00:00', '2027-01-01T00:00:00'));
  assert.equal(d.revenue, 200);
  assert.equal(d.fees, 40);
  assert.equal(d.cost, 60);
  assert.equal(d.grossProfit, 100);
  assert.deepEqual(d.expenses, [{ category: 'Embalagem', amount: 40 }]);
  assert.equal(d.result, 60);
  assert.equal(d.resultPct, 30);
});
