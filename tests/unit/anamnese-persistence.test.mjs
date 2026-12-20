import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { mergeClients } from '../../src/services/clientReconciliationService.ts';
import { createEmptyGelAnamnese } from '../../src/services/anamneseService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const anamneseModalSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'AnamneseModal.tsx'), 'utf8');
const editClientModalSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Modals', 'EditClientModal.tsx'), 'utf8');
const signaturePadSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Shared', 'SignaturePad.tsx'), 'utf8');
const appSrc = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
const codeGsSrc = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');

test('1. AnamneseModal and EditClientModal do not reset in-progress edits/signature on 30s background client sync', () => {
  assert.match(anamneseModalSrc, /initializedSessionKeyRef/);
  assert.match(anamneseModalSrc, /const sessionKey = `\$\{client\.id\}::\$\{type\}`/);
  assert.match(anamneseModalSrc, /if \(initializedSessionKeyRef\.current === sessionKey\)/);

  // Error banner is shown both at top and near the Save button at bottom
  const errorMatches = anamneseModalSrc.match(/\{error && \(/g) || [];
  assert.ok(errorMatches.length >= 2, 'Error banner must appear near the bottom submit button as well as the top');

  // EditClientModal has the same background-sync protection
  assert.match(editClientModalSrc, /initializedClientIdRef/);
  assert.match(editClientModalSrc, /if \(initializedClientIdRef\.current === client\.id\)/);
});

test('2. SignaturePad ignores its own emitted dataUrl so multi-stroke signatures never clear/wipe, and compacts PNG for Sheets', () => {
  assert.match(signaturePadSrc, /lastEmittedValueRef/);
  assert.match(signaturePadSrc, /if \(value === lastEmittedValueRef\.current\) return/);
  assert.match(signaturePadSrc, /if \(cancelled \|\| isDrawingRef\.current\) return/);
  assert.match(signaturePadSrc, /exportCompactSignaturePng/);
  assert.match(signaturePadSrc, /MAX_COMPACT_SIGNATURE_CHARS\s*=\s*18000/);
});

test('3. mergeClients preserves and deep-merges anamnese (gel + depilacao, observacoes, assinatura) without dropping data', () => {
  const gelRecord = {
    ...createEmptyGelAnamnese({ name: 'Maria Silva', phone: '(12) 99111-2233' }),
    observacoes: 'Alergia leve a primer ácido; usar linha hipoalergênica.',
    termoAceito: true,
    assinaturaDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
    assinadoEm: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z'
  };

  // Duplicate 1 has saved anamnese.gel; Duplicate 2 has a longer full name & anamnese: undefined
  const merged = mergeClients([
    {
      id: 'client-12991112233',
      name: 'Maria Silva',
      initials: 'MS',
      phone: '(12) 99111-2233',
      tier: 'Frequente',
      status: 'frequente',
      lastVisit: '',
      lastService: '',
      nextMaintenanceDays: 0,
      daysRemainingOrOverdue: '',
      isOverdue: false,
      ltv: 0,
      ltvFormatted: 'R$ 0,00',
      laminaType: '',
      oiliness: '',
      allergies: '',
      onycholysis: '',
      preferredShape: '',
      preferredColor: '',
      products: { preparer: '', baseGel: '', tensionPoint: '', topCoat: '' },
      privateNotes: '',
      anamnese: { gel: gelRecord }
    },
    {
      id: 'client-5512991112233',
      name: 'Maria Silva Oliveira',
      initials: 'MS',
      phone: '+55 (12) 99111-2233',
      tier: 'Frequente',
      status: 'frequente',
      lastVisit: '16/12/2026',
      lastService: 'Alongamento na Fibra de Vidro',
      nextMaintenanceDays: 0,
      daysRemainingOrOverdue: '',
      isOverdue: false,
      ltv: 160,
      ltvFormatted: 'R$ 160,00',
      laminaType: '',
      oiliness: '',
      allergies: '',
      onycholysis: '',
      preferredShape: '',
      preferredColor: '',
      products: { preparer: '', baseGel: '', tensionPoint: '', topCoat: '' },
      privateNotes: '',
      anamnese: undefined
    }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Maria Silva Oliveira');
  assert.ok(merged[0].anamnese?.gel, 'Saved gel anamnese must survive merge when incoming duplicate has anamnese: undefined');
  assert.equal(merged[0].anamnese?.gel?.observacoes, 'Alergia leve a primer ácido; usar linha hipoalergênica.');
  assert.equal(merged[0].anamnese?.gel?.assinaturaDataUrl, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==');
});

test('4. App.tsx uses clientsSyncVersionRef so stale 30s background polls never overwrite a just-saved anamnese', () => {
  assert.match(appSrc, /const clientsSyncVersionRef = useRef<number>\(0\)/);
  assert.match(appSrc, /const versionAtStart = clientsSyncVersionRef\.current/);
  assert.match(appSrc, /clientsSyncVersionRef\.current === versionAtStart/);
  assert.match(appSrc, /handleUpdateClient[\s\S]{0,400}clientsSyncVersionRef\.current \+= 1/);
});

test('5. Apps Script saveClientProfile + getClientsData roundtrips Gel anamnese observacoes and signature intact', () => {
  const sheets = {};
  const makeSheet = (name, rows) => ({
    getName: () => name,
    getLastRow: () => rows.length,
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    getRange: (r, c, numRows, numCols) => ({
      setValues: (vals) => {
        for (let i = 0; i < numRows; i++) {
          const idx = r - 1 + i;
          while (rows.length <= idx) rows.push([]);
          for (let j = 0; j < numCols; j++) {
            rows[idx][c - 1 + j] = vals[i][j];
          }
        }
      }
    }),
    setFrozenRows: () => {}
  });

  const agendamentosRows = [
    ['Timestamp', 'Nome', 'Telefone', 'Email', 'Servico', 'Data', 'Hora', 'Sinal', 'Status', 'ID', 'Notas', 'Local', 'End', 'Add', 'Custom', 'SvcId', 'Nasc'],
    [new Date(), 'Carla Mendes', '(12) 99222-3344', '', 'Alongamento na Fibra de Vidro', '2026-12-16', '14:00', 64, 'confirmado', 'apt-1', '', 'salon', '', '[]', '', 'alongamento-fibra-slim', '']
  ];
  const perfisRows = [['ID', 'Telefone Normalizado', 'Perfil JSON', 'Atualizado em']];
  sheets['Agendamentos'] = makeSheet('Agendamentos', agendamentosRows);
  sheets['Perfis de Clientes'] = makeSheet('Perfis de Clientes', perfisRows);

  const sandbox = {
    console,
    JSON,
    Date,
    Math,
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => {
          const r = [];
          sheets[n] = makeSheet(n, r);
          return sheets[n];
        }
      }),
      flush: () => {}
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {} }) }
  };
  vm.createContext(sandbox);
  vm.runInContext(codeGsSrc, sandbox);
  sandbox.getOfficialSheet = () => sheets['Agendamentos'];

  const saveRes = sandbox.saveClientProfile({
    id: 'client-12992223344',
    name: 'Carla Mendes',
    phone: '(12) 99222-3344',
    anamnese: {
      gel: {
        ...createEmptyGelAnamnese({ name: 'Carla Mendes', phone: '(12) 99222-3344' }),
        observacoes: 'Prefere formato amendoado curto; cutícula sensível.',
        termoAceito: true,
        assinaturaDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
        assinadoEm: '2026-12-16T14:00:00.000Z',
        updatedAt: '2026-12-16T14:00:00.000Z'
      }
    }
  });
  assert.equal(saveRes.status, 'success');
  assert.equal(saveRes.saved, true);

  const fetched = sandbox.getClientsData();
  assert.equal(fetched.status, 'success');
  const carla = fetched.clients.find(c => c.name === 'Carla Mendes');
  assert.ok(carla, 'Client must be returned by getClientsData');
  assert.equal(carla.anamnese?.gel?.observacoes, 'Prefere formato amendoado curto; cutícula sensível.');
  assert.equal(carla.anamnese?.gel?.assinaturaDataUrl, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==');
});

test('6. Apps Script getClientsData & saveClientProfile survive phone-format mismatch (9 vs 11 digits), duplicate Perfis rows, and write Fichas de Anamnese backup', () => {
  const sheets = {};
  const makeSheet = (name, rows) => ({
    getName: () => name,
    getLastRow: () => rows.length,
    getDataRange: () => ({ getValues: () => rows.map(r => [...r]) }),
    deleteRow: (idx) => { rows.splice(idx - 1, 1); },
    getRange: (r, c, numRows, numCols) => ({
      setValues: (vals) => {
        for (let i = 0; i < numRows; i++) {
          const idx = r - 1 + i;
          while (rows.length <= idx) rows.push([]);
          for (let j = 0; j < numCols; j++) {
            rows[idx][c - 1 + j] = vals[i][j];
          }
        }
      }
    }),
    setFrozenRows: () => {}
  });

  // Agendamentos has 9-digit phone without DDD; Perfis de Clientes has 11-digit phone WITH anamnese + a stale duplicate row below it WITHOUT anamnese
  const agendamentosRows = [
    ['Timestamp', 'Nome', 'Telefone', 'Email', 'Servico', 'Data', 'Hora', 'Sinal', 'Status', 'ID', 'Notas', 'Local', 'End', 'Add', 'Custom', 'SvcId', 'Nasc'],
    [new Date(), 'Beatriz Almeida', '99444-5566', '', 'Alongamento na Fibra de Vidro', '2026-12-20', '10:00', 64, 'confirmado', 'apt-bea-1', '', 'salon', '', '[]', '', 'alongamento-fibra-slim', '']
  ];
  const savedWithAnamnese = {
    id: 'client-12994445566',
    name: 'Beatriz Almeida',
    phone: '(12) 99444-5566',
    anamnese: {
      gel: {
        ...createEmptyGelAnamnese({ name: 'Beatriz Almeida', phone: '(12) 99444-5566' }),
        observacoes: 'Unha fina, usar fibra delicada.',
        termoAceito: true,
        assinaturaDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
        assinadoEm: '2026-12-20T13:00:00.000Z',
        updatedAt: '2026-12-20T13:00:00.000Z'
      }
    }
  };
  const staleDuplicateWithoutAnamnese = {
    id: 'client-994445566',
    name: 'Beatriz Almeida',
    phone: '99444-5566'
  };
  const perfisRows = [
    ['ID', 'Telefone Normalizado', 'Perfil JSON', 'Atualizado em'],
    ['client-12994445566', '12994445566', JSON.stringify(savedWithAnamnese), new Date()],
    ['client-994445566', '994445566', JSON.stringify(staleDuplicateWithoutAnamnese), new Date()]
  ];

  sheets['Agendamentos'] = makeSheet('Agendamentos', agendamentosRows);
  sheets['Perfis de Clientes'] = makeSheet('Perfis de Clientes', perfisRows);
  let flushed = 0;

  const sandbox = {
    console,
    JSON,
    Date,
    Math,
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => {
          const r = [];
          sheets[n] = makeSheet(n, r);
          return sheets[n];
        }
      }),
      flush: () => { flushed += 1; }
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put: () => {} }) }
  };
  vm.createContext(sandbox);
  vm.runInContext(codeGsSrc, sandbox);
  sandbox.getOfficialSheet = () => sheets['Agendamentos'];

  // 1. Even BEFORE re-saving, getClientsData MUST recover the saved anamnese across phone mismatch & duplicate row!
  const beforeSave = sandbox.getClientsData();
  const beaBefore = beforeSave.clients.find(c => c.name === 'Beatriz Almeida');
  assert.ok(beaBefore, 'Beatriz must appear in clients list');
  assert.equal(beaBefore.anamnese?.gel?.observacoes, 'Unha fina, usar fibra delicada.');
  assert.equal(beaBefore.anamnese?.gel?.assinaturaDataUrl, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==');

  // 2. Saving cleans up duplicate row in Perfis de Clientes, flushes, and records readable backup in Fichas de Anamnese
  const saveRes = sandbox.saveClientProfile(savedWithAnamnese);
  assert.equal(saveRes.status, 'success');
  assert.equal(saveRes.saved, true);
  assert.equal(flushed >= 1, true);
  assert.equal(perfisRows.length, 2, 'Duplicate Perfis de Clientes row must be collapsed into 1 row');
  assert.ok(sheets['Fichas de Anamnese'], 'Backup tab Fichas de Anamnese must be created');
  const logRows = sheets['Fichas de Anamnese'].getDataRange().getValues();
  assert.equal(logRows.length, 2);
  assert.equal(logRows[1][2], 'Beatriz Almeida');
  assert.equal(logRows[1][4], 'Área em Gel');
  assert.equal(logRows[1][6], 'Sim');
  assert.equal(logRows[1][8], 'Unha fina, usar fibra delicada.');
});

test('7. UI confirmation & preview wiring: SignaturePad ref flush, AnamneseModal saved summary screen, and ClientsTab inline preview', () => {
  const clientsTabSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'Admin', 'ClientsTab.tsx'), 'utf8');
  assert.match(signaturePadSrc, /getSignatureDataUrl/);
  assert.match(signaturePadSrc, /onLostPointerCapture=\{finishStroke\}/);
  assert.match(anamneseModalSrc, /Ficha salva na nuvem com sucesso!/);
  assert.match(anamneseModalSrc, /signaturePadRef\.current\?\.getSignatureDataUrl\(\)/);
  assert.match(clientsTabSrc, /selectedClientPhoneKey/);
  assert.match(clientsTabSrc, /Observações salvas/);
  assert.match(clientsTabSrc, /Assinatura salva ✓/);
});
