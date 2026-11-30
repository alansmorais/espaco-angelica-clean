import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');
const appsscriptJson = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'apps-script', 'appsscript.json'), 'utf8')
);

function createDriveHarness({ createFileImpl, setSharingImpl, folderFiles = [], getFolderImpl } = {}) {
  const warnings = [];
  const errors = [];
  const props = { APPS_SCRIPT_TOKEN: 'admin-token' };

  const defaultCreateFile = () => ({
    getId: () => 'uploaded-file-123',
    setSharing: setSharingImpl || (() => {})
  });

  const makeIterator = (items) => {
    let idx = 0;
    return {
      hasNext: () => idx < items.length,
      next: () => items[idx++]
    };
  };

  const folder = {
    createFile: createFileImpl || defaultCreateFile,
    getFiles: () => makeIterator(folderFiles)
  };

  const context = {
    console: {
      log: () => {},
      warn: (m) => warnings.push(String(m)),
      error: (m) => errors.push(String(m))
    },
    Logger: { log: () => {} },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
      Permission: { VIEW: 'VIEW' },
      getFolderById: getFolderImpl || ((id) => {
        assert.equal(id, '1JGypjL9OqGL5i2OUrjiGMKxkWD11YuAw');
        return folder;
      })
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] ?? null,
        setProperty: (k, v) => { props[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} })
    },
    Utilities: {
      base64Decode: (s) => Buffer.from(String(s), 'base64'),
      newBlob: (data, contentType, name) => ({ data, contentType, name })
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({
        setMimeType: () => ({ getContent: () => text })
      })
    },
    Date,
    String,
    Number,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    Error
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  const post = (payload) => JSON.parse(
    context.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()
  );

  return { context, post, warnings, errors };
}

test('1. appsscript.json preserva todos os oauthScopes existentes e executeAs USER_DEPLOYING', () => {
  assert.equal(appsscriptJson.webapp.executeAs, 'USER_DEPLOYING');
  assert.ok(appsscriptJson.oauthScopes.includes('https://www.googleapis.com/auth/drive'));
  assert.ok(appsscriptJson.oauthScopes.includes('https://www.googleapis.com/auth/drive.file'));
  assert.ok(appsscriptJson.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets'));
  assert.ok(appsscriptJson.oauthScopes.includes('https://www.googleapis.com/auth/calendar'));
});

test('2. uploadPhoto conclui com sucesso e devolve URL thumbnail?id=&sz=w1000 mesmo quando setSharing lança "Exception: Brak dostępu: DriveApp."', () => {
  const { post, warnings } = createDriveHarness({
    setSharingImpl: () => {
      throw new Error('Brak dostępu: DriveApp.');
    }
  });

  const res = post({
    action: 'uploadPhoto',
    token: 'admin-token',
    imageBase64: Buffer.from('fake-jpeg-bytes').toString('base64'),
    fileName: 'procedimento.jpg',
    mimeType: 'image/jpeg'
  });

  assert.equal(res.status, 'success');
  assert.equal(res.fileId, 'uploaded-file-123');
  assert.equal(res.url, 'https://drive.google.com/thumbnail?id=uploaded-file-123&sz=w1000');
  assert.equal(res.thumbnailUrl, 'https://drive.google.com/thumbnail?id=uploaded-file-123&sz=w600');
  assert.equal(res.sharingApplied, false);
  assert.ok(warnings.some(w => w.includes('uploaded-file-123') && w.includes('setSharing')));
});

test('3. uploadPhoto aplica partilha normalmente quando a conta tem permissão de partilha', () => {
  let sharingCalledWith = null;
  const { post } = createDriveHarness({
    setSharingImpl: (access, perm) => {
      sharingCalledWith = { access, perm };
    }
  });

  const res = post({
    action: 'uploadPhoto',
    token: 'admin-token',
    imageBase64: Buffer.from('fake-jpeg-bytes').toString('base64'),
    fileName: 'procedimento.jpg',
    mimeType: 'image/jpeg'
  });

  assert.equal(res.status, 'success');
  assert.equal(res.sharingApplied, true);
  assert.deepEqual(sharingCalledWith, { access: 'ANYONE_WITH_LINK', perm: 'VIEW' });
});

test('4. uploadPhoto devolve erro claro DRIVE_WRITE_DENIED se createFile falhar por falta de permissão de escrita', () => {
  const { post } = createDriveHarness({
    createFileImpl: () => {
      throw new Error('Brak dostępu: DriveApp.');
    }
  });

  const res = post({
    action: 'uploadPhoto',
    token: 'admin-token',
    imageBase64: Buffer.from('fake-jpeg-bytes').toString('base64'),
    fileName: 'procedimento.jpg',
    mimeType: 'image/jpeg'
  });

  assert.equal(res.status, 'error');
  assert.equal(res.code, 'DRIVE_WRITE_DENIED');
  assert.match(res.message, /Sem permissão de escrita/i);
});

test('5. listDrivePhotos lista imagens válidas e ignora ficheiro individual inacessível sem quebrar o seletor', () => {
  const { post, warnings } = createDriveHarness({
    folderFiles: [
      {
        isTrashed: () => false,
        getMimeType: () => 'image/jpeg',
        getId: () => 'img-1',
        getName: () => 'unha-1.jpg',
        getLastUpdated: () => new Date('2026-11-29T10:00:00Z')
      },
      {
        isTrashed: () => { throw new Error('Brak dostępu: DriveApp.'); }
      },
      {
        isTrashed: () => false,
        getMimeType: () => 'image/png',
        getId: () => 'img-2',
        getName: () => 'unha-2.png',
        getLastUpdated: () => new Date('2026-11-30T08:00:00Z')
      }
    ]
  });

  const res = post({
    action: 'listDrivePhotos',
    token: 'admin-token'
  });

  assert.equal(res.status, 'success');
  assert.equal(res.total, 2);
  assert.deepEqual(res.photos.map(p => p.id), ['img-2', 'img-1']);
  assert.equal(res.photos[0].url, 'https://drive.google.com/thumbnail?id=img-2&sz=w1000');
  assert.equal(res.photos[0].thumbnailUrl, 'https://drive.google.com/thumbnail?id=img-2&sz=w600');
  assert.equal(warnings.length, 1);
});

test('6. normalizeDriveImageUrl_ converte URLs legadas uc?export=view e /file/d/ para thumbnail?id=&sz=w1000', () => {
  const { context } = createDriveHarness();
  assert.equal(
    context.normalizeDriveImageUrl_('https://drive.google.com/uc?export=view&id=1vKuIyxGX2jFKwvaK1EPOEnDC-Blevtma'),
    'https://drive.google.com/thumbnail?id=1vKuIyxGX2jFKwvaK1EPOEnDC-Blevtma&sz=w1000'
  );
  assert.equal(
    context.normalizeDriveImageUrl_('https://drive.google.com/file/d/1w4Di4fKY4tlq29oseW9R4n72qo2CBhmL/view?usp=sharing'),
    'https://drive.google.com/thumbnail?id=1w4Di4fKY4tlq29oseW9R4n72qo2CBhmL&sz=w1000'
  );
  assert.equal(
    context.normalizeDriveImageUrl_('https://drive.google.com/thumbnail?id=1w4Di4fKY4tlq29oseW9R4n72qo2CBhmL&sz=w1000'),
    'https://drive.google.com/thumbnail?id=1w4Di4fKY4tlq29oseW9R4n72qo2CBhmL&sz=w1000'
  );
});
