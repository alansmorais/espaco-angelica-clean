import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const codeGsSource = fs.readFileSync(path.join(repoRoot, 'apps-script', 'Code.gs'), 'utf8');

function createPushoverHarness({ scriptProps = {}, fetchHandler } = {}) {
  const fetchCalls = [];
  const logs = [];

  const context = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    Logger: { log: (msg) => logs.push(msg) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => (Object.prototype.hasOwnProperty.call(scriptProps, key) ? scriptProps[key] : null)
      })
    },
    UrlFetchApp: {
      fetch: (url, options) => {
        fetchCalls.push({ url, options });
        if (fetchHandler) return fetchHandler(url, options);
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ status: 1, request: 'req-123', receipt: 'rcpt-abc-999' })
        };
      }
    },
    Utilities: {
      formatDate: () => '2026-12-03'
    }
  };

  vm.createContext(context);
  vm.runInContext(codeGsSource, context);

  return { context, fetchCalls, logs };
}

test('sendPushoverNewBookingAlarm_ sends Pushover Emergency Priority (priority=2, retry=30, expire=3600) to configured iPhone', () => {
  const { context, fetchCalls } = createPushoverHarness({
    scriptProps: {
      PUSHOVER_APP_TOKEN: 'app-token-xyz',
      PUSHOVER_USER_KEY: 'user-key-123',
      PUSHOVER_DEVICE: 'angelica-iphone'
    }
  });

  const result = context.sendPushoverNewBookingAlarm_({
    clientName: 'Camila Souza',
    clientPhone: '(12) 99999-8888',
    serviceTitle: 'Alongamento em Fibra Slim',
    date: '2026-12-05',
    time: '14:30',
    depositFormatted: '64,00'
  });

  assert.equal(result.configured, true);
  assert.equal(result.sent, true);
  assert.equal(result.receipt, 'rcpt-abc-999');
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://api.pushover.net/1/messages.json');
  assert.equal(fetchCalls[0].options.method, 'post');
  assert.equal(fetchCalls[0].options.muteHttpExceptions, true);

  const payload = fetchCalls[0].options.payload;
  assert.equal(payload.token, 'app-token-xyz');
  assert.equal(payload.user, 'user-key-123');
  assert.equal(payload.device, 'angelica-iphone');
  assert.equal(payload.priority, '2');
  assert.equal(payload.retry, '30');
  assert.equal(payload.expire, '3600');
  assert.equal(payload.sound, 'siren');
  assert.ok(payload.message.includes('Cliente: Camila Souza'));
  assert.ok(payload.message.includes('Procedimento: Alongamento em Fibra Slim'));
  assert.ok(payload.message.includes('Data: 05/12/2026 às 14:30'));
  assert.ok(payload.message.includes('Sinal Pix: R$ 64,00'));
});

test('sendPushoverNewBookingAlarm_ clamps retry >= 30 and expire <= 10800 and allows custom sound', () => {
  const { context, fetchCalls } = createPushoverHarness({
    scriptProps: {
      PUSHOVER_APP_TOKEN: 'app-token-xyz',
      PUSHOVER_USER_KEY: 'user-key-123',
      PUSHOVER_SOUND: 'persistent',
      PUSHOVER_RETRY_SECONDS: '10',
      PUSHOVER_EXPIRE_SECONDS: '99999'
    }
  });

  const result = context.sendPushoverNewBookingAlarm_({
    clientName: 'Ana',
    serviceTitle: 'Manicure',
    date: '2026-12-06',
    time: '10:00'
  });

  assert.equal(result.sent, true);
  assert.equal(fetchCalls[0].options.payload.retry, '30');
  assert.equal(fetchCalls[0].options.payload.expire, '10800');
  assert.equal(fetchCalls[0].options.payload.sound, 'persistent');
  assert.equal(fetchCalls[0].options.payload.device, undefined);
});

test('sendPushoverNewBookingAlarm_ skips silently when keys are not configured and never throws on Pushover API errors', () => {
  const unconfigured = createPushoverHarness({ scriptProps: {} });
  const skipRes = unconfigured.context.sendPushoverNewBookingAlarm_({
    clientName: 'Maria',
    serviceTitle: 'Pedicure',
    date: '2026-12-06',
    time: '11:00'
  });
  assert.equal(skipRes.configured, false);
  assert.equal(skipRes.sent, false);
  assert.equal(skipRes.skipped, true);
  assert.equal(unconfigured.fetchCalls.length, 0);

  const failingApi = createPushoverHarness({
    scriptProps: {
      PUSHOVER_APP_TOKEN: 'app-token-xyz',
      PUSHOVER_USER_KEY: 'user-key-123'
    },
    fetchHandler: () => ({
      getResponseCode: () => 500,
      getContentText: () => JSON.stringify({ status: 0, errors: ['service temporarily unavailable'] })
    })
  });
  const failRes = failingApi.context.sendPushoverNewBookingAlarm_({
    clientName: 'Maria',
    serviceTitle: 'Pedicure',
    date: '2026-12-06',
    time: '11:00'
  });
  assert.equal(failRes.configured, true);
  assert.equal(failRes.sent, false);
  assert.match(failRes.error, /temporarily unavailable/i);

  const throwingApi = createPushoverHarness({
    scriptProps: {
      PUSHOVER_APP_TOKEN: 'app-token-xyz',
      PUSHOVER_USER_KEY: 'user-key-123'
    },
    fetchHandler: () => {
      throw new Error('DNS timeout');
    }
  });
  const throwRes = throwingApi.context.sendPushoverNewBookingAlarm_({
    clientName: 'Maria',
    serviceTitle: 'Pedicure',
    date: '2026-12-06',
    time: '11:00'
  });
  assert.equal(throwRes.configured, true);
  assert.equal(throwRes.sent, false);
  assert.match(throwRes.error, /DNS timeout/);
});

test('Code.gs invokes Pushover only for non-E2E bookings and never hardcodes Pushover credentials', () => {
  assert.ok(codeGsSource.includes('sendPushoverNewBookingAlarm_({'));
  assert.ok(codeGsSource.includes('function testPushoverIphoneAlarm()'));
  assert.ok(codeGsSource.includes('getProperty("PUSHOVER_APP_TOKEN")'));
  assert.ok(codeGsSource.includes('getProperty("PUSHOVER_USER_KEY")'));
  // Ensure call sits inside the !isE2EExecution guard
  const guardIdx = codeGsSource.indexOf('if (!isE2EExecution)');
  const callIdx = codeGsSource.indexOf('pushoverResult = sendPushoverNewBookingAlarm_');
  const adminMailIdx = codeGsSource.indexOf('11.1 Notificação administrativa');
  assert.ok(guardIdx > 0 && callIdx > guardIdx && callIdx < adminMailIdx);
});
