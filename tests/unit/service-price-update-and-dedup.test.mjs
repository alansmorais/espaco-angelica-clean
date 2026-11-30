import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');
const financialTabSource = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'FinancialTab.tsx'), 'utf8');

const SERVICE_HEADER = [
  'ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração',
  'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'
];

function createSheet(name, initialRows) {
  const rows = initialRows.map(r => [...r]);
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    getDataRange: () => ({
      getValues: () => rows.map(r => [...r])
    }),
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValue: () => (rows[row - 1] ? (rows[row - 1][col - 1] ?? '') : ''),
      getDisplayValue: () => String(rows[row - 1] ? (rows[row - 1][col - 1] ?? '') : ''),
      setValue: (val) => {
        while (rows.length < row) rows.push([]);
        while (rows[row - 1].length < col) rows[row - 1].push('');
        rows[row - 1][col - 1] = val;
      },
      setValues: (vals) => {
        for (let r = 0; r < numRows; r++) {
          const targetRow = row - 1 + r;
          while (rows.length <= targetRow) rows.push([]);
          for (let c = 0; c < numCols; c++) {
            while (rows[targetRow].length <= col - 1 + c) rows[targetRow].push('');
            rows[targetRow][col - 1 + c] = vals[r][c];
          }
        }
      }
    }),
    appendRow: (newRow) => {
      rows.push([...newRow]);
    },
    deleteRow: (rowNumber) => {
      rows.splice(rowNumber - 1, 1);
    },
    _rows: rows
  };
}

function createHarness(sheetDefs) {
  const sheets = sheetDefs.map(({ name, rows }) => createSheet(name, rows));
  const spreadsheet = {
    getSheets: () => sheets.slice(),
    getSheetByName: (name) => sheets.find(s => s.getName() === name) || null
  };

  const props = {
    APPS_SCRIPT_TOKEN: 'admin-secret',
    SPREADSHEET_ID: '1dB23gq_EiQtCT-TQcdEK1yHV0lk5X0TkkIZKbnqTRs0',
    GOOGLE_CALENDAR_ID: 'angelikm19@gmail.com'
  };

  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: () => {} },
    SpreadsheetApp: { openById: () => spreadsheet },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] ?? null,
        setProperty: (k, v) => { props[k] = v; }
      })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        _text: text,
        setMimeType() { return this; },
        getContent() { return this._text; }
      })
    },
    Session: {
      getScriptTimeZone: () => 'America/Sao_Paulo',
      getEffectiveUser: () => ({ getEmail: () => 'alanpkmorais@gmail.com' })
    },
    Utilities: {
      getUuid: () => '00000000-0000-4000-8000-000000000000'
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  return {
    context,
    sheets,
    getSheet: (name) => sheets.find(s => s.getName() === name),
    post(payload) {
      const out = context.doPost({ postData: { contents: JSON.stringify(payload) } });
      return JSON.parse(out.getContent());
    }
  };
}

test('getOfficialServicesCatalogueResponse prefers the more recently updated duplicate across Servicos and Depilação', () => {
  const harness = createHarness([
    {
      name: 'Servicos',
      rows: [
        SERVICE_HEADER,
        ['depilacao-braco-completo', 'Braço Completo', 'depilacao', 40, 'R$ 40,00', '30', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-05T04:57:10Z')],
        ['depilacao-costas-completas', 'Costas Completas', 'depilacao', 45, 'R$ 45,00', '30', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-05T04:57:46Z')]
      ]
    },
    {
      name: 'Depilação',
      rows: [
        SERVICE_HEADER,
        ['depilacao-braco-completo', 'Braço Completo', 'depilacao', 25, 'R$ 25,00', '30min', '', 'Desc', 'Obs', '', '', true, new Date('2026-10-24T01:03:05Z')],
        ['depilacao-costas-completas', 'Costas Completas', 'depilacao', 50, 'R$ 50,00', '30min', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-30T03:46:14Z')]
      ]
    }
  ]);

  const res = harness.context.getOfficialServicesCatalogueResponse();
  assert.equal(res.status, 'success');
  assert.equal(res.services.length, 2);

  const costas = res.services.find(s => s.id === 'depilacao-costas-completas');
  assert.equal(costas.price, 50, 'Newer price in Depilação (50) must win over stale row in Servicos (45)');
  assert.equal(costas.priceFormatted, 'R$ 50,00');

  const braco = res.services.find(s => s.id === 'depilacao-braco-completo');
  assert.equal(braco.price, 40, 'Newer price in Servicos (40) must win over older row in Depilação (25)');
  assert.equal(braco.priceFormatted, 'R$ 40,00');
});

test('saveService updates Depilação price, removes stale duplicate from Servicos, and reload keeps new price', () => {
  const harness = createHarness([
    {
      name: 'Servicos',
      rows: [
        SERVICE_HEADER,
        ['alongamento-fibra-slim', 'Alongamento na Fibra de Vidro', 'alongamento', 160, 'R$ 160,00', '2h 00min', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-29T17:04:25Z')],
        ['depilacao-costas-completas', 'Costas Completas', 'depilacao', 45, 'R$ 45,00', '30', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-05T04:57:46Z')]
      ]
    },
    {
      name: 'Depilação',
      rows: [
        SERVICE_HEADER,
        ['depilacao-costas-completas', 'Costas Completas', 'depilacao', 50, 'R$ 50,00', '30min', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-30T03:46:14Z')]
      ]
    }
  ]);

  const saveRes = harness.post({
    action: 'saveService',
    token: 'admin-secret',
    id: 'depilacao-costas-completas',
    title: 'Costas Completas',
    category: 'depilacao',
    price: '55,50',
    priceFormatted: 'R$ 45,00', // stale client string must be ignored in favor of parsed numeric price
    duration: '30min',
    description: 'Depilação integral das costas.',
    note: 'Sensação de limpeza.',
    imageUrl: 'https://drive.google.com/uc?export=view&id=1w4Di4fKY4tlq29oseW9R4n72qo2CBhmL',
    specs: ['Costas completas'],
    active: true
  });

  assert.equal(saveRes.status, 'success');
  assert.equal(saveRes.saved, true);
  assert.equal(saveRes.removedDuplicateRows, 1);
  assert.equal(saveRes.service.price, 55.5);
  assert.equal(saveRes.service.priceFormatted, 'R$ 55,50');
  assert.equal(saveRes.service.imageUrl, 'https://drive.google.com/thumbnail?id=1w4Di4fKY4tlq29oseW9R4n72qo2CBhmL&sz=w1000');

  // Stale duplicate in Servicos must be removed; Depilação must have the single updated row.
  const servicosRows = harness.getSheet('Servicos')._rows;
  assert.equal(servicosRows.some(r => r[0] === 'depilacao-costas-completas'), false);

  const depilacaoRows = harness.getSheet('Depilação')._rows;
  assert.equal(depilacaoRows.length, 2);
  assert.equal(depilacaoRows[1][3], 55.5);
  assert.equal(depilacaoRows[1][4], 'R$ 55,50');

  // Subsequent getServices reload must return the new price with zero skipped rows.
  const reloadRes = harness.context.getOfficialServicesCatalogueResponse();
  assert.equal(reloadRes.status, 'success');
  assert.equal(reloadRes.diagnostics.rowsSkipped, 0);
  const costas = reloadRes.services.find(s => s.id === 'depilacao-costas-completas');
  assert.equal(costas.price, 55.5);
  assert.equal(costas.priceFormatted, 'R$ 55,50');
});

test('getOfficialServicesCatalogueResponse derives priceFormatted from numeric Column D even if Column E is stale', () => {
  const harness = createHarness([
    {
      name: 'Servicos',
      rows: [
        SERVICE_HEADER,
        ['spa-das-maos-ouro', 'Spa dos Pés', 'spa', 115, 'R$ 90,00', '60', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-30T08:00:00Z')]
      ]
    },
    { name: 'Depilação', rows: [SERVICE_HEADER] }
  ]);

  const res = harness.context.getOfficialServicesCatalogueResponse();
  assert.equal(res.status, 'success');
  assert.equal(res.services[0].price, 115);
  assert.equal(res.services[0].priceFormatted, 'R$ 115,00');
});

test('saveService rejects invalid or non-positive prices without modifying the sheet', () => {
  const harness = createHarness([
    {
      name: 'Servicos',
      rows: [
        SERVICE_HEADER,
        ['spa-das-maos-ouro', 'Spa dos Pés', 'spa', 90, 'R$ 90,00', '60', '', 'Desc', 'Obs', '', '', true, new Date('2026-11-29T08:00:00Z')]
      ]
    },
    { name: 'Depilação', rows: [SERVICE_HEADER] }
  ]);

  const badRes = harness.post({
    action: 'saveService',
    token: 'admin-secret',
    id: 'spa-das-maos-ouro',
    title: 'Spa dos Pés',
    category: 'spa',
    price: 0,
    duration: '1h 00min'
  });

  assert.equal(badRes.status, 'error');
  assert.equal(harness.getSheet('Servicos')._rows[1][3], 90);
});

test('FinancialTab preserves all official categories including depilacao and parses pure numeric durations', () => {
  for (const cat of ['alongamento', 'manutencao', 'esmaltacao', 'banho-gel', 'blindagem', 'tradicional', 'nailart', 'spa', 'domicilio', 'depilacao']) {
    assert.ok(
      financialTabSource.includes(`value: '${cat}'`),
      `FinancialTab OFFICIAL_SERVICE_CATEGORIES must include '${cat}'`
    );
  }
  assert.ok(
    financialTabSource.includes('inputMode="decimal"'),
    'FinancialTab price input must accept decimal BRL values without snapping to zero'
  );
  assert.ok(
    financialTabSource.includes('pureMinutesMatch'),
    'FinancialTab parseDurationToMinutes must parse pure numeric durations like "30" and "160"'
  );
});
