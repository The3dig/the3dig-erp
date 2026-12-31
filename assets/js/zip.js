/* The3dig ERP — abre ZIP (o que o Drive baixa) e planilha .xlsx, sem biblioteca externa. */
(function () {
  'use strict';

  const FULL32 = 0xffffffff;
  const broken = () => new Error('Este ZIP está incompleto ou com defeito. Baixe de novo.');

  const view = async (blob, from, to) => new DataView(await blob.slice(from, to).arrayBuffer());
  const big = (data, at) => Number(data.getBigUint64(at, true));

  async function unpack(file, start, packed, method) {
    const head = await view(file, start, start + 30);
    if (head.getUint32(0, true) !== 0x04034b50) throw broken();
    const from = start + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const data = file.slice(from, from + packed);
    if (method === 0) return data;
    if (method !== 8) throw new Error('Este ZIP usa uma compactação que o ERP não lê.');
    return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
  }

  /** Lista o ZIP sem carregar tudo na memória: [{ path, size, open() → Blob }]. */
  async function list(file) {
    const tailSize = Math.min(file.size, 65600);
    const tail = await view(file, file.size - tailSize, file.size);
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end -= 1;
    if (end < 0) throw broken();
    let count = tail.getUint16(end + 10, true);
    let size = tail.getUint32(end + 12, true);
    let offset = tail.getUint32(end + 16, true);
    if (count === 0xffff || size === FULL32 || offset === FULL32) { // arquivo grande (ZIP64)
      if (end < 20 || tail.getUint32(end - 20, true) !== 0x07064b50) throw broken();
      const at = big(tail, end - 12);
      const head = await view(file, at, at + 56);
      count = big(head, 32);
      size = big(head, 40);
      offset = big(head, 48);
    }

    const dir = await view(file, offset, offset + size);
    const names = new TextDecoder();
    const out = [];
    let at = 0;
    for (let i = 0; i < count; i += 1) {
      if (at + 46 > dir.byteLength || dir.getUint32(at, true) !== 0x02014b50) throw broken();
      const method = dir.getUint16(at + 10, true);
      let packed = dir.getUint32(at + 20, true);
      let real = dir.getUint32(at + 24, true);
      const nameSize = dir.getUint16(at + 28, true);
      const extraSize = dir.getUint16(at + 30, true);
      let start = dir.getUint32(at + 42, true);
      const path = names.decode(new Uint8Array(dir.buffer, at + 46, nameSize));
      // Campos que não cabem em 32 bits vão para o bloco extra 0x0001, nesta ordem.
      let extra = at + 46 + nameSize;
      const extraEnd = extra + extraSize;
      while (extra + 4 <= extraEnd) {
        const id = dir.getUint16(extra, true);
        const length = dir.getUint16(extra + 2, true);
        if (id === 1) {
          let field = extra + 4;
          if (real === FULL32) { real = big(dir, field); field += 8; }
          if (packed === FULL32) { packed = big(dir, field); field += 8; }
          if (start === FULL32) start = big(dir, field);
        }
        extra += 4 + length;
      }
      at = extraEnd + dir.getUint16(at + 32, true);
      if (!path.endsWith('/')) {
        const entry = { packed, start, method };
        out.push({ path, size: real, open: () => unpack(file, entry.start, entry.packed, entry.method) });
      }
    }
    return out;
  }

  /* ----------------------------- planilha .xlsx ----------------------------- */

  const columnOf = (ref) => String(ref || 'A').replace(/\d+/g, '').split('')
    .reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const textOf = (node) => Array.from(node.getElementsByTagName('t'), (t) => t.textContent).join('');

  /** Planilha → [{ name, rows: [[texto, …], …] }], na ordem das abas. */
  async function readXlsx(file) {
    const files = new Map((await list(file)).map((entry) => [entry.path, entry]));
    const xml = async (path) => {
      const entry = files.get(path);
      if (!entry) return null;
      return new DOMParser().parseFromString(await (await entry.open()).text(), 'application/xml');
    };
    const book = await xml('xl/workbook.xml');
    const links = await xml('xl/_rels/workbook.xml.rels');
    if (!book || !links) throw new Error('Este arquivo não é uma planilha .xlsx.');
    const shared = await xml('xl/sharedStrings.xml');
    const strings = shared ? Array.from(shared.getElementsByTagName('si'), textOf) : [];
    const target = new Map(Array.from(links.getElementsByTagName('Relationship'), (link) => [link.getAttribute('Id'), link.getAttribute('Target')]));

    const sheets = [];
    for (const sheet of Array.from(book.getElementsByTagName('sheet'))) {
      const path = String(target.get(sheet.getAttribute('r:id')) || '').replace(/^\/?(xl\/)?/, 'xl/');
      const page = await xml(path);
      if (!page) continue;
      const rows = Array.from(page.getElementsByTagName('row'), (row) => {
        const cells = [];
        Array.from(row.getElementsByTagName('c')).forEach((cell) => {
          const value = cell.getElementsByTagName('v')[0];
          const type = cell.getAttribute('t');
          let text = value ? value.textContent : '';
          if (type === 's') text = strings[Number(text)] || '';
          else if (type === 'inlineStr') text = textOf(cell);
          else if (type !== 'str' && text && Number.isFinite(Number(text))) {
            // Número: escreve do jeito brasileiro, que é o que o leitor de planilhas espera.
            text = String(Math.round(Number(text) * 1e6) / 1e6).replace('.', ',');
          }
          cells[columnOf(cell.getAttribute('r'))] = text;
        });
        return Array.from(cells, (cell) => cell || '');
      });
      sheets.push({ name: sheet.getAttribute('name') || '', rows });
    }
    return sheets;
  }

  /** Aba → texto separado por tabulação, igual ao que se cola do Google Planilhas. */
  const toText = (rows) => rows.map((row) => row.map((cell) => String(cell).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');

  window.ERP = window.ERP || {};
  window.ERP.Zip = { list, readXlsx, toText };
})();
