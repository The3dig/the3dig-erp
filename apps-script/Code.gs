function doPost(e) {
  try {
    const payload = JSON.parse(e.postData && e.postData.contents ? e.postData.contents : '{}');
    const sheetName = String(payload.sheet || 'Mercado Livre');
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);

    if (!sheet) {
      return jsonResponse({ ok: false, error: 'A aba "' + sheetName + '" não existe.' });
    }

    const products = Array.isArray(payload.products) ? payload.products : [];
    const headerRow = 9;
    const headers = [
      'SKU', 'Produto', 'Custo pago (R$)', 'Preço de venda (R$)',
      'Estoque', 'Estoque mínimo', 'Concorrência', 'Canal'
    ];

    const values = products.map(function (product) {
      return [
        String(product.sku || ''),
        String(product.name || ''),
        Number(product.cost || 0),
        Number(product.price || 0),
        Number(product.stock || 0),
        Number(product.minStock || 0),
        Number(product.competitionPrice || 0),
        String(product.channel || 'mercadolivre')
      ];
    });

    sheet.getRange(headerRow, 1, 1, headers.length).setValues([headers]);

    const lastRow = sheet.getLastRow();
    if (lastRow >= headerRow + 1) {
      sheet.getRange(headerRow + 1, 1, lastRow - headerRow, headers.length).clearContent();
    }

    if (values.length) {
      sheet.getRange(headerRow + 1, 1, values.length, headers.length).setValues(values);
    }

    sheet.getRange(headerRow + 1, 3, Math.max(values.length, 1), 2).setNumberFormat('R$ #,##0.00');
    sheet.getRange(headerRow + 1, 5, Math.max(values.length, 1), 2).setNumberFormat('0');

    return jsonResponse({
      ok: true,
      sheet: sheetName,
      updated: values.length,
      exportedAt: payload.exportedAt || ''
    });
  } catch (error) {
    return jsonResponse({ ok: false, error: String(error) });
  }
}

function jsonResponse(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
