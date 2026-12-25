import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pool } from '../backend/src/db/pool.js';

const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];
const chromePath = chromeCandidates.find((candidate) => fs.existsSync(candidate));
if (!chromePath) throw new Error('Chrome not found');

const port = 9337;
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'churchconnect-ui-'));
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true },
);

let websocket;
let nextId = 1;
const pending = new Map();
const pageErrors = [];
const consoleErrors = [];
const failedResponses = [];

function call(method, params = {}) {
  const id = nextId++;
  websocket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function waitFor(predicate, timeoutMs = 15000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch {
      // The page or browser is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('Timed out waiting for browser state');
}

async function evaluate(expression) {
  const result = await call('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Browser evaluation failed');
  }
  return result.result?.value;
}

async function navigate(url) {
  await call('Page.navigate', { url });
  await waitFor(async () => {
    return evaluate(
      `document.readyState === 'complete' && typeof window.ChurchApp === 'object'`,
    );
  }, 20000);
}

async function auditInlineHandlers(label) {
  return evaluate(`(() => {
    const broken = [];
    const handlers = new Set();
    document.querySelectorAll('[onclick]').forEach((element) => {
      const source = element.getAttribute('onclick') || '';
      const names = [...source.matchAll(/ChurchApp\\.([A-Za-z_$][\\w$]*)/g)]
        .map((match) => match[1]);
      names.forEach((name) => handlers.add(name));
      names.forEach((name) => {
        if (typeof window.ChurchApp[name] !== 'function') {
          broken.push({ name, tag: element.tagName, text: element.textContent.trim().slice(0, 80) });
        }
      });
    });
    return {
      label: ${JSON.stringify(label)},
      buttons: document.querySelectorAll('button').length,
      handlers: handlers.size,
      broken,
    };
  })()`);
}

async function postJson(pathname, body) {
  const response = await fetch(`http://localhost:4000${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function adminToken() {
  const login = await postJson('/api/auth/login', {
    email: 'admin@maximummiracle.org',
    password: 'grace',
  });
  assert.equal(login.response.status, 200, 'Admin login failed');
  if (login.data.token) return login.data.token;
  assert.equal(login.data.mfaRequired, true, 'Admin MFA challenge missing');
  const request = await postJson('/api/auth/mfa/request', {
    ticket: login.data.ticket,
    method: 'email',
  });
  assert.equal(request.response.status, 200, 'Admin MFA code request failed');
  const verify = await postJson('/api/auth/mfa', {
    ticket: login.data.ticket,
    code: request.data.debugCode,
  });
  assert.equal(verify.response.status, 200, 'Admin MFA verification failed');
  assert.ok(verify.data.token, 'Admin MFA did not return a token');
  return verify.data.token;
}

const expectedExternalFailures = (item) =>
  item.url.includes('/api/youtube/feed') ||
  item.url.includes('/api/channel-feed');

const testEmail = `uismoke${Date.now().toString(36)}@test.org`;
const testPassword = 'UiSmokePass!123';

try {
  const staffToken = await adminToken();
  const register = await fetch('http://localhost:4000/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'UI Smoke Tester',
      email: testEmail,
      password: testPassword,
      branchId: 'b1',
      phone: '+254700009999',
    }),
  });
  assert.equal(register.status, 201, `UI test registration failed: ${await register.text()}`);

  const target = await waitFor(async () => {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return tabs.find((tab) => tab.type === 'page');
  });

  websocket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    websocket.addEventListener('open', resolve, { once: true });
    websocket.addEventListener('error', reject, { once: true });
  });
  websocket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result || {});
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      pageErrors.push(message.params.exceptionDetails?.text || 'JavaScript exception');
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      const text = message.params.entry.text || '';
      if (!/favicon|ERR_BLOCKED_BY_CLIENT/i.test(text)) {
        consoleErrors.push({
          text,
          url: message.params.entry.url || '',
          source: message.params.entry.source || '',
        });
      }
    }
    if (message.method === 'Network.responseReceived') {
      const response = message.params.response;
      if (response.status >= 400) {
        failedResponses.push({
          status: response.status,
          url: response.url,
          type: message.params.type,
        });
      }
    }
  });

  await call('Page.enable');
  await call('Runtime.enable');
  await call('Log.enable');
  await call('Network.enable');

  await navigate('http://localhost:4000/');
  const officeAudit = await auditInlineHandlers('office-auth');
  assert.deepEqual(officeAudit.broken, [], `Broken office handlers: ${JSON.stringify(officeAudit.broken)}`);

  await evaluate(
    `localStorage.setItem('church2_token', ${JSON.stringify(staffToken)}); location.reload(); true`,
  );
  await waitFor(async () => {
    return evaluate(
      `document.getElementById('app-container')?.style.display === 'flex'`,
    );
  }, 20000);

  const staffTabs = [
    'admin_dashboard',
    'admin_registrations',
    'admin_directory',
    'admin_financials',
    'admin_staff',
    'admin_ministry',
    'admin_groups',
    'admin_kids',
    'admin_discipleship',
    'admin_sermons',
    'admin_followups',
    'admin_communications',
    'admin_settings',
    'mobile_preview',
  ];
  for (const tab of staffTabs) {
    const exists = await evaluate(
      `!!document.querySelector('.nav-link[data-tab="${tab}"]')`,
    );
    if (!exists) continue;
    await evaluate(
      `document.querySelector('.nav-link[data-tab="${tab}"]')?.click()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 180));
    const visible = await evaluate(
      `(() => {
        const panel = document.getElementById(${JSON.stringify(tab)});
        return !!panel && getComputedStyle(panel).display !== 'none';
      })()`,
    );
    assert.equal(visible, true, `Staff tab did not open: ${tab}`);
    console.log(`PASS | staff tab ${tab}`);
  }
  const officeAppAudit = await auditInlineHandlers('office-app');
  assert.deepEqual(officeAppAudit.broken, [], `Broken office app handlers: ${JSON.stringify(officeAppAudit.broken)}`);
  await evaluate(`localStorage.removeItem('church2_token'); true`);

  await navigate('http://localhost:4000/member.html');
  const memberAuthAudit = await auditInlineHandlers('member-auth');
  assert.deepEqual(memberAuthAudit.broken, [], `Broken member auth handlers: ${JSON.stringify(memberAuthAudit.broken)}`);

  await evaluate(`(() => {
    const set = (id, value) => {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('login-email', ${JSON.stringify(testEmail)});
    set('login-password', ${JSON.stringify(testPassword)});
    document.getElementById('login-form').requestSubmit();
    return true;
  })()`);

  await waitFor(async () => {
    return evaluate(
      `document.getElementById('app-container')?.style.display === 'flex' &&
       document.getElementById('auth-screen')?.style.display === 'none'`,
    );
  }, 20000);

  const memberAudit = await auditInlineHandlers('member-app');
  assert.deepEqual(memberAudit.broken, [], `Broken member app handlers: ${JSON.stringify(memberAudit.broken)}`);

  const views = [
    ['home', 'mobile-home'],
    ['sermons', 'mobile-sermons'],
    ['bible', 'mobile-bible'],
    ['give', 'mobile-give'],
    ['history', 'mobile-history'],
    ['kids', 'mobile-kids'],
    ['profile', 'mobile-profile'],
  ];

  for (const [view, elementId] of views) {
    await evaluate(
      `document.querySelector('.mobile-tab-btn[data-view="${view}"]')?.click()`,
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const visible = await evaluate(
      `(() => {
        const element = document.getElementById(${JSON.stringify(elementId)});
        return !!element && getComputedStyle(element).display !== 'none';
      })()`,
    );
    assert.equal(visible, true, `Member tab did not open: ${view}`);
    console.log(`PASS | member tab ${view}`);
  }

  await evaluate(`document.querySelector('.mobile-tab-btn[data-view="home"]')?.click()`);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const quickActions = await evaluate(
    `document.querySelectorAll('.mobile-quick-tile').length`,
  );
  assert.ok(quickActions >= 5, `Expected member quick actions, found ${quickActions}`);

  assert.deepEqual(pageErrors, [], `Page JavaScript errors: ${pageErrors.join(' | ')}`);
  const unexpectedConsoleErrors = consoleErrors.filter(
    (item) => !expectedExternalFailures(item),
  );
  const unexpectedResponses = failedResponses.filter(
    (item) => !expectedExternalFailures(item),
  );
  assert.deepEqual(
    unexpectedConsoleErrors,
    [],
    `Browser console errors: ${JSON.stringify(unexpectedConsoleErrors)}`,
  );
  assert.deepEqual(
    unexpectedResponses,
    [],
    `Failed browser responses: ${JSON.stringify(unexpectedResponses)}`,
  );
  const externalFailures = failedResponses.filter(expectedExternalFailures);
  if (externalFailures.length) {
    console.log(
      `WARN | external sermon feeds unavailable: ${externalFailures.map((r) => r.url).join(', ')}`,
    );
  }

  console.log(
    `PASS | inline handlers: office=${officeAppAudit.handlers}, member=${memberAudit.handlers}, broken=0`,
  );
  console.log(`PASS | member buttons=${memberAudit.buttons}, quickActions=${quickActions}`);
  console.log('PASS | no page or console errors');
} finally {
  try {
    websocket?.close();
  } catch {}
  chrome.kill();
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch {}
  try {
    await pool.query(
      `DELETE FROM followups WHERE registration_id IN
         (SELECT id FROM registrations WHERE email = $1)`,
      [testEmail],
    );
    await pool.query('DELETE FROM registrations WHERE email = $1', [testEmail]);
    await pool.query('DELETE FROM members WHERE email = $1', [testEmail]);
    await pool.query('DELETE FROM users WHERE email = $1', [testEmail]);
  } catch (error) {
    console.error('Cleanup warning:', error.message);
  }
  await pool.end();
}
