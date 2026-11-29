import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');
const syncGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'CalendarFirstDurationSync.gs'), 'utf8');

const SERVICE_HEADER = [
  'ID', 'Título', 'Categoria', 'Preço', 'Preço Formatado', 'Duração',
  'Badge', 'Descrição', 'Observação', 'Imagem URL', 'Especificações', 'Ativo', 'Atualizado Em'
];

const SAMPLE_GENERAL_ROWS = [
  SERVICE_HEADER,
  ['manutencao-fibra-vidro', 'Manutenção de Crescimento', 'manutencao', 120, 'R$ 120,00', '2h 00min', 'Mais Pedido', '', '', '', '', true, '']
];

const SAMPLE_DEPILATION_ROWS = [
  SERVICE_HEADER,
  ['depilacao-full-body', 'Depilação Full Body', 'depilacao', 300, 'R$ 300,00', '2h 30min', 'Mais Pedido', '', '', 'https://drive.google.com/thumbnail?id=1', '', true, ''],
  ['depilacao-buco', 'Buço', 'depilacao', 12, 'R$ 12,00', '15min', 'Popular', '', '', 'https://drive.google.com/thumbnail?id=2', '', true, ''],
  ['depilacao-costeletas', 'Costeletas', 'rosto', 15, 'R$ 15,00', '15min', '', '', '', '', '', true, ''],
  ['depilacao-virilha-completa', 'Virilha Completa', 'depilacao', 70, 'R$ 70,00', '45min', 'Mais Pedido', '', '', 'https://drive.google.com/thumbnail?id=3', '', true, ''],
  ['depilacao-inativa-teste', 'Teste Inativo', 'depilacao', 25, 'R$ 25,00', '20min', '', '', '', '', '', false, '']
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
  let insertSheetCalls = 0;
  const consoleErrors = [];

  const spreadsheet = {
    getSheets: () => sheets.slice(),
    getSheetByName: (name) => sheets.find(s => s.getName() === name) || null,
    insertSheet: () => {
      insertSheetCalls++;
      throw new Error('insertSheet must never be called when resolving official sheets');
    }
  };

  const props = {
    APPS_SCRIPT_TOKEN: 'admin-secret',
    SPREADSHEET_ID: '1dB23gq_EiQtCT-TQcdEK1yHV0lk5X0TkkIZKbnqTRs0',
    GOOGLE_CALENDAR_ID: 'angelikm19@gmail.com'
  };

  const context = {
    console: {
      log: () => {},
      warn: () => {},
      error: (msg) => consoleErrors.push(String(msg))
    },
    Logger: { log: () => {} },
    SpreadsheetApp: {
      openById: () => spreadsheet,
      flush: () => {}
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] ?? null,
        setProperty: (k, v) => { props[k] = String(v); },
        setProperties: (o) => Object.assign(props, o)
      })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    Calendar: {
      Events: { list: () => ({ items: [] }) }
    },
    ScriptApp: {
      getProjectTriggers: () => []
    },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: {
      formatDate: () => '2026-11-29',
      getUuid: () => '12345678-1234-1234-1234-1234567890ab'
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        setMimeType: () => ({ getContent: () => text })
      })
    },
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    Error,
    Set,
    isNaN,
    isFinite
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);
  vm.runInContext(syncGsSource, context);

  const post = (payload) => JSON.parse(
    context.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()
  );
  const get = (params) => JSON.parse(
    context.doGet({ parameter: params }).getContent()
  );

  return {
    context,
    spreadsheet,
    sheets,
    post,
    get,
    consoleErrors,
    getInsertSheetCalls: () => insertSheetCalls
  };
}

test('1. Resolve aba oficial chamada "Depilação" (NFC e NFD) em leitura, saveService e sincronização', () => {
  for (const exactName of ['Depilação', 'Depilação'.normalize('NFD')]) {
    const { context, get, post, getInsertSheetCalls } = createHarness([
      { name: 'Servicos', rows: SAMPLE_GENERAL_ROWS },
      { name: exactName, rows: SAMPLE_DEPILATION_ROWS }
    ]);

    const resolved = context.resolveServicesSheetForCategory_('depilacao');
    assert.equal(resolved.ok, true);
    assert.equal(resolved.sheet.getName(), exactName);

    const resolvedAccentedCategory = context.resolveServicesSheetForCategory_('Depilação');
    assert.equal(resolvedAccentedCategory.ok, true);
    assert.equal(resolvedAccentedCategory.sheet.getName(), exactName);

    const catalog = get({ action: 'getServices' });
    assert.equal(catalog.status, 'success');
    assert.equal(catalog.diagnostics.depilationSheetFound, true);
    assert.equal(catalog.diagnostics.depilationSheetName, exactName);
    assert.equal(catalog.diagnostics.depilationServices, 5);

    const saved = post({
      action: 'saveService',
      token: 'admin-secret',
      id: 'depilacao-buco',
      title: 'Buço',
      category: 'depilacao',
      price: 12,
      priceFormatted: 'R$ 12,00',
      duration: '15min',
      active: true
    });
    assert.equal(saved.status, 'success', saved.message);
    assert.equal(saved.saved, true);
    assert.equal(getInsertSheetCalls(), 0);
  }
});

test('2. Resolve aba oficial chamada "Depilacao" sem acento', () => {
  const { context, get, post } = createHarness([
    { name: 'Servicos', rows: SAMPLE_GENERAL_ROWS },
    { name: 'Depilacao', rows: SAMPLE_DEPILATION_ROWS }
  ]);

  const resolved = context.resolveServicesSheetForCategory_('depilacao');
  assert.equal(resolved.ok, true);
  assert.equal(resolved.sheet.getName(), 'Depilacao');

  const catalog = get({ action: 'getServices' });
  assert.equal(catalog.status, 'success');
  assert.equal(catalog.diagnostics.depilationSheetName, 'Depilacao');
  assert.equal(catalog.diagnostics.depilationServices, 5);

  const saved = post({
    action: 'saveService',
    token: 'admin-secret',
    id: 'depilacao-buco',
    title: 'Buço',
    category: 'depilacao',
    price: 12,
    duration: '15min',
    active: true
  });
  assert.equal(saved.status, 'success', saved.message);
});

test('3. Resolve aba oficial com espaços extras no início e no final do nome', () => {
  for (const spacedName of ['  Depilação  ', ' Depilacao ', '\tDepilação\n']) {
    const { context, get, post } = createHarness([
      { name: 'Servicos', rows: SAMPLE_GENERAL_ROWS },
      { name: spacedName, rows: SAMPLE_DEPILATION_ROWS }
    ]);

    const resolved = context.resolveServicesSheetForCategory_('  Depilação ');
    assert.equal(resolved.ok, true, `Falhou para "${spacedName}"`);
    assert.equal(resolved.sheet.getName(), spacedName);

    const catalog = get({ action: 'getServices' });
    assert.equal(catalog.status, 'success');
    assert.equal(catalog.diagnostics.depilationSheetFound, true);
    assert.equal(catalog.diagnostics.depilationServices, 5);

    const saved = post({
      action: 'saveService',
      token: 'admin-secret',
      id: 'depilacao-buco',
      title: 'Buço',
      category: 'depilacao',
      price: 12,
      duration: '15min',
      active: true
    });
    assert.equal(saved.status, 'success', saved.message);
  }
});

test('4. Resolve aba oficial ignorando diferenças de capitalização', () => {
  for (const casedName of ['DEPILAÇÃO', 'depilação', 'DEPILACAO', 'dEpIlAçÃo']) {
    const { context, get } = createHarness([
      { name: 'SERVICOS', rows: SAMPLE_GENERAL_ROWS },
      { name: casedName, rows: SAMPLE_DEPILATION_ROWS }
    ]);

    const resolved = context.resolveServicesSheetForCategory_('DEPILAÇÃO');
    assert.equal(resolved.ok, true);
    assert.equal(resolved.sheet.getName(), casedName);

    const catalog = get({ action: 'getServices' });
    assert.equal(catalog.status, 'success');
    assert.equal(catalog.diagnostics.depilationSheetName, casedName);
    assert.equal(catalog.diagnostics.depilationServices, 5);
  }
});

test('5. Quando a aba está realmente ausente, não seleciona abas por aproximação e não cria aba automaticamente', () => {
  const { context, post, getInsertSheetCalls } = createHarness([
    { name: 'Servicos', rows: SAMPLE_GENERAL_ROWS },
    { name: 'Depilação Backup', rows: SAMPLE_DEPILATION_ROWS },
    { name: 'Depilacao Antiga', rows: SAMPLE_DEPILATION_ROWS },
    { name: 'Manicure', rows: SAMPLE_GENERAL_ROWS }
  ]);

  const resolved = context.resolveServicesSheetForCategory_('depilacao');
  assert.equal(resolved.ok, false);
  assert.equal(resolved.errorCode, 'SHEET_NOT_FOUND');
  assert.equal(resolved.sheet, null);
  assert.match(resolved.message, /Aba oficial 'Depilação' ou 'Depilacao' não encontrada/i);

  const saved = post({
    action: 'saveService',
    token: 'admin-secret',
    id: 'depilacao-buco',
    title: 'Buço',
    category: 'depilacao',
    price: 12,
    duration: '15min',
    active: true
  });
  assert.equal(saved.status, 'error');
  assert.equal(saved.code, 'SHEET_NOT_FOUND');
  assert.equal(getInsertSheetCalls(), 0, 'Nunca deve criar aba automaticamente');
});

test('6. Quando há duas abas candidatas, interrompe com erro claro e registra as candidatas para revisão administrativa', () => {
  const { context, get, post, spreadsheet, consoleErrors, getInsertSheetCalls } = createHarness([
    { name: 'Servicos', rows: SAMPLE_GENERAL_ROWS },
    { name: 'Depilação', rows: SAMPLE_DEPILATION_ROWS },
    { name: 'Depilacao', rows: SAMPLE_DEPILATION_ROWS }
  ]);

  const resolved = context.resolveServicesSheetForCategory_('depilacao');
  assert.equal(resolved.ok, false);
  assert.equal(resolved.errorCode, 'AMBIGUOUS_SHEETS');
  assert.deepEqual(Array.from(resolved.candidates), ['Depilação', 'Depilacao']);
  assert.match(resolved.message, /Múltiplas abas candidatas/i);
  assert.ok(consoleErrors.some(msg => msg.includes('Depilação') && msg.includes('Depilacao')));

  const catalog = get({ action: 'getServices' });
  assert.equal(catalog.status, 'error');
  assert.equal(catalog.code, 'AMBIGUOUS_SHEETS');
  assert.deepEqual(Array.from(catalog.candidates), ['Depilação', 'Depilacao']);

  const saved = post({
    action: 'saveService',
    token: 'admin-secret',
    id: 'depilacao-buco',
    title: 'Buço',
    category: 'depilacao',
    price: 12,
    duration: '15min',
    active: true
  });
  assert.equal(saved.status, 'error');
  assert.equal(saved.code, 'AMBIGUOUS_SHEETS');
  assert.deepEqual(Array.from(saved.candidates), ['Depilação', 'Depilacao']);

  assert.throws(() => context.cfsReadCatalog_(spreadsheet), /Múltiplas abas candidatas/i);
  assert.equal(getInsertSheetCalls(), 0);
});

test('7. Leitura dos serviços, preços, durações e estado ativo/inativo reais da aba Depilação sem duplicar nem alterar dados', () => {
  const { get, sheets } = createHarness([
    { name: 'Servicos', rows: SAMPLE_GENERAL_ROWS },
    { name: 'Depilação', rows: SAMPLE_DEPILATION_ROWS }
  ]);

  const res = get({ action: 'getServices' });
  assert.equal(res.status, 'success');
  assert.equal(res.diagnostics.spreadsheetId, '1dB23gq_EiQtCT-TQcdEK1yHV0lk5X0TkkIZKbnqTRs0');
  assert.deepEqual(Array.from(res.diagnostics.sheetsRead), ['Servicos', 'Depilação']);
  assert.equal(res.diagnostics.depilationServices, 5);

  const virilha = res.services.find(s => s.id === 'depilacao-virilha-completa');
  assert.equal(virilha.title, 'Virilha Completa');
  assert.equal(virilha.category, 'depilacao');
  assert.equal(virilha.price, 70);
  assert.equal(virilha.duration, '45min');
  assert.equal(virilha.active, true);

  // Costeletas tem "rosto" na coluna C na planilha real, mas a aba Depilação é autoritativa para categoria
  const costeletas = res.services.find(s => s.id === 'depilacao-costeletas');
  assert.equal(costeletas.category, 'depilacao');
  assert.equal(costeletas.price, 15);
  assert.equal(costeletas.duration, '15min');

  const inactive = res.services.find(s => s.id === 'depilacao-inativa-teste');
  assert.equal(inactive.active, false);

  // Garante que leitura não alterou nenhuma célula da aba Depilação
  assert.deepEqual(sheets[1]._rows, SAMPLE_DEPILATION_ROWS);
});
