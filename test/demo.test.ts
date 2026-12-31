import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request, type IncomingMessage } from 'node:http';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Prisma } from '@prisma/client';
import { listRecordedDowntime } from '../app/dashboard-downtime.ts';
import { dashboardMonitorsQuery } from '../app/dashboard-monitors.ts';
import { createTestDatabase } from './database.ts';

const database = createTestDatabase();
const privateTarget = 'http://127.0.0.1:38001/private-verification-target';
const allowedOrigins = 'https://status.example, http://127.0.0.1:38001';
const token = randomBytes(32).toString('hex');
const credentials = (password: string) => `Basic ${Buffer.from(`operator:${password}`).toString('base64')}`;
const operator = { Authorization: credentials(token) };
let stopMainDashboard: (() => Promise<void>) | undefined;
let origin: string;

async function actionIds(path: string) {
  const { node, edge } = JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  return [...Object.keys(node), ...Object.keys(edge)];
}

async function stopDashboard(server: ChildProcess) {
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
}

async function startDashboard(dashboardToken: string, onStop: (stop: () => Promise<void>) => void,
  monitorOrigins = allowedOrigins) {
  const ready = Promise.withResolvers<string>();
  const next = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
  const server = spawn(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      ...process.env, NODE_ENV: 'production',
      DATABASE_URL: database.datasourceUrl, DASHBOARD_TOKEN: dashboardToken,
      MONITOR_ALLOWED_ORIGINS: monitorOrigins,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  onStop(() => stopDashboard(server));
  let startup = '';
  server.stdout?.on('data', (chunk) => {
    startup += chunk;
    const url = startup.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)\s/);
    if (url) ready.resolve(url[1]);
  });
  server.once('error', ready.reject);
  server.once('exit', (code) => ready.reject(new Error(`Next.js exited during startup (${code})`)));
  return ready.promise;
}

before(async () => {
  database.migrate();
  origin = await startDashboard(token, (stop) => { stopMainDashboard = stop; });
}, { timeout: 20_000 });

after(async () => {
  try {
    await stopMainDashboard?.();
  } finally {
    await database.close();
  }
});

function assertReadOnlyDemo(html: string) {
  assert.match(html, /Public demo/);
  assert.match(html, /Webhook delivery/);
  assert.match(html, /Unknown/);
  assert.match(html, /HTTP 503/);
  assert.match(html, /Incident timeline/);
  assert.doesNotMatch(html, /Recorded downtime|Downtime by hour/);
  assert.doesNotMatch(html, /<(?:form|button|input)\b|private-verification-target|\$ACTION_/i);
}

test('public demo is exported without scheduling controls or server actions', async () => {
  const html = await readFile(new URL('../demo/out/index.html', import.meta.url), 'utf8');
  assertReadOnlyDemo(html);
  assert.deepEqual(await actionIds('../demo/.next/server/server-reference-manifest.json'), []);
});

test('the private dashboard fails closed when credentials are missing from configuration', { timeout: 20_000 }, async (context) => {
  const unconfigured = await startDashboard('', (stop) => context.after(stop));
  const dashboard = await fetch(unconfigured, { headers: operator });
  assert.equal(dashboard.status, 503);
  assert.match(await dashboard.text(), /Set DASHBOARD_TOKEN/);
  const demo = await fetch(`${unconfigured}/demo`);
  assert.equal(demo.status, 200);
  assertReadOnlyDemo(await demo.text());
});

test('only an authenticated local operator can read the dashboard and update scheduling', async () => {
  const monitor = await database.db.monitor.create({
    data: { name: 'Private verification monitor', url: privateTarget },
  });
  const { node } = JSON.parse(await readFile(new URL('../.next/server/server-reference-manifest.json', import.meta.url), 'utf8'));
  const action = Object.keys(node).find((id) => node[id].exportedName === 'setMonitorEnabled');
  assert.ok(action, 'Expected a server action in the private dashboard build');
  const enabled = async () => (await database.db.monitor.findUniqueOrThrow({
    where: { id: monitor.id },
  })).enabled;

  const page = await fetch(`${origin}/demo`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assertReadOnlyDemo(html);
  assert.doesNotMatch(html, /Private verification monitor/);
  const [anonymous, wrongPassword, privateHead] = await Promise.all([
    fetch(origin),
    fetch(`${origin}/?older=1`, { headers: { Authorization: credentials(randomBytes(32).toString('hex')), RSC: '1' } }),
    fetch(origin, { method: 'HEAD' }),
  ]);
  for (const response of [anonymous, wrongPassword, privateHead]) {
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate') ?? '', /^Basic /);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    assert.doesNotMatch(await response.text(), /Private verification monitor/);
  }
  const dashboard = await fetch(origin, { headers: operator });
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.headers.get('cache-control') ?? '', /private.*no-store/);
  const privateHtml = await dashboard.text();
  assert.match(privateHtml, /Private verification monitor/);
  assert.match(privateHtml, /No recorded downtime in the last 24 hours/);
  assert.equal(privateHtml.includes(token), false);
  const submit = async (path: string, extraHeaders: Record<string, string> = {}) => {
    const body = JSON.stringify([monitor.id, false, null, null]);
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const post = request(`${origin}${path}`, {
        method: 'POST',
        headers: {
          'Next-Action': action,
          'Content-Type': 'text/plain',
          'Content-Length': Buffer.byteLength(body),
          ...extraHeaders,
        },
      }, resolve);
      post.on('error', reject);
      post.end(body);
    });
    let text = '';
    for await (const chunk of response.setEncoding('utf8')) text += chunk;
    return { status: response.statusCode, headers: response.headers, text };
  };

  const publicOrigins: Record<string, string>[] = [{}, { ...operator, Origin: origin }];
  for (const headers of publicOrigins) {
    const publicWrite = await submit('/demo', headers);
    assert.equal(publicWrite.status, 405);
    assert.equal(publicWrite.headers.allow, 'GET, HEAD');
    assert.equal(await enabled(), true);
  }

  const anonymousWrite = await submit('/', { Origin: origin });
  assert.equal(anonymousWrite.status, 401);
  assert.equal(await enabled(), true);

  const localWithoutOrigin = await submit('/', operator);
  assert.match(localWithoutOrigin.text, /Open the dashboard on the local machine/);
  assert.equal(await enabled(), true);

  const mismatchedOrigin = await submit('/', { ...operator, Origin: `https://${new URL(origin).host}` });
  assert.match(mismatchedOrigin.text, /Open the dashboard on the local machine/);
  assert.equal(await enabled(), true);

  const remoteHost = 'dashboard.example';
  const remoteOperator = await submit('/', { ...operator, Host: remoteHost, Origin: `http://${remoteHost}` });
  assert.match(remoteOperator.text, /Open the dashboard on the local machine/);
  assert.equal(await enabled(), true);

  const localOperator = await submit('/', { ...operator, Origin: origin });
  assert.equal(localOperator.status, 200);
  assert.equal(await enabled(), false);
  await database.db.monitor.delete({ where: { id: monitor.id } });
});

test('dashboard shows the highest-id check per monitor and paginates incident history', async () => {
  const { db } = database;
  const openedAt = new Date('2029-01-01T10:00:00Z');
  const createMonitor = (name: string, enabled: boolean) => db.monitor.create({
    data: { name, enabled, url: privateTarget },
  });
  const live = await createMonitor('Live target', true);
  const paused = await createMonitor('Paused target', false);
  const archived = await createMonitor('default-history-99', true);
  await createMonitor('Unchecked target', true);
  const latestAt = new Date('2028-12-31T10:00:00Z');
  await db.check.createMany({
    data: [live, paused, archived].flatMap(({ id }) => Array.from({ length: 2_000 }, () => ({
      monitorId: id, success: false, httpStatus: 500, checkedAt: openedAt, latencyMs: 5,
    }))),
  });
  await db.check.createMany({
    data: [
      { monitorId: live.id, success: true, httpStatus: 200, checkedAt: latestAt, latencyMs: 7 },
      { monitorId: paused.id, success: false, httpStatus: null, checkedAt: latestAt, latencyMs: 9 },
      { monitorId: archived.id, success: false, httpStatus: 503, checkedAt: latestAt, latencyMs: 11 },
    ],
  });
  await db.$executeRaw`ANALYZE "Monitor", "Check"`;
  const plan = await db.$queryRaw<{ 'QUERY PLAN': string }[]>(
    Prisma.sql`EXPLAIN ANALYZE ${dashboardMonitorsQuery}`,
  );
  const planText = plan.map((row) => row['QUERY PLAN']).join('\n');
  assert.match(planText, /Limit .*actual.*rows=1.*loops=4/);
  assert.match(planText, /Index Scan Backward using "Check_monitorId_id_idx"/);

  const results = await db.incident.createManyAndReturn({
    data: Array.from({ length: 43 }, (_, index) => ({
      monitorId: index % 2 ? paused.id : archived.id,
      openedAt,
      resolvedAt: new Date(openedAt.getTime() + (index + 1) * 1_000),
    })),
    select: { id: true, resolvedAt: true },
  });
  const expected = results.sort((a, b) => b.id - a.id).map(({ resolvedAt }) => resolvedAt?.toISOString());
  const render = async (path: string) => {
    const response = await fetch(`${origin}${path}`, { headers: operator });
    assert.equal(response.status, 200);
    return response.text();
  };
  const timeline = (html: string) => {
    const list = html.match(/<h2 id="incident-title".*?<ol>(.*?)<\/ol>/s)?.[1];
    assert.ok(list);
    return [...list.matchAll(/Resolved <time datetime="([^"]+)"/gi)].map((match) => match[1]);
  };
  const first = await render('/');
  assert.deepEqual([...first.matchAll(/<dd>(\d+)<\/dd>/g)].map((match) => match[1]), ['1', '0', '1']);
  const monitorRows = new Map([...first.matchAll(/role="rowheader">([^<]+)<\/th>(.*?)<\/tr>/gs)]
    .map(([, name, row]) => [name, row]));
  assert.match(monitorRows.get('Live target') ?? '', /HTTP 200.*7 ms.*2028-12-31T10:00:00\.000Z/s);
  assert.match(monitorRows.get('Paused target') ?? '', /Request failed.*9 ms.*>Paused<\/span>/s);
  assert.match(monitorRows.get('default-history-99') ?? '', /HTTP 503.*11 ms.*Archived/s);
  assert.match(monitorRows.get('Unchecked target') ?? '', />Unknown<\/span>/);
  assert.deepEqual(timeline(first), expected.slice(0, 20));
  const older = first.match(/href="([^"]+)">Older incidents/);
  assert.ok(older);
  const second = await render(older[1]);
  assert.deepEqual(timeline(second), expected.slice(20, 40));
  const last = second.match(/href="([^"]+)">Older incidents/);
  assert.ok(last);
  const third = await render(last[1]);
  assert.deepEqual(timeline(third), expected.slice(40));
  assert.doesNotMatch(third, />Older incidents<\/a>/);
  const newer = third.match(/href="([^"]+)">Newer incidents/);
  assert.ok(newer);
  assert.deepEqual(timeline(await render(newer[1])), expected.slice(20, 40));
});

test('recorded downtime clips incident intervals and counts overlapping time once', async () => {
  const { db } = database;
  const end = new Date(Date.now() - 3_600_000);
  const start = end.getTime() - 86_400_000;
  const at = (seconds: number) => new Date(start + seconds * 1_000);
  const names = ['Overlap target', 'Open target', 'Window end target', 'No downtime target'];
  const monitors = await db.monitor.createManyAndReturn({
    data: names.map((name) => ({ name, url: privateTarget })),
  });
  const ids = new Map(monitors.map(({ name, id }) => [name, id]));
  const [overlap, open, windowEnd, none] = names.map((name) => {
    const id = ids.get(name);
    assert.ok(id);
    return id;
  });
  await db.incident.createMany({
    data: [
      { monitorId: overlap, openedAt: at(-300), resolvedAt: at(240) },
      { monitorId: overlap, openedAt: at(120), resolvedAt: at(420) },
      { monitorId: overlap, openedAt: at(42_000), resolvedAt: at(42_065) },
      { monitorId: overlap, openedAt: at(43_170), resolvedAt: at(43_250) },
      { monitorId: open, openedAt: at(86_100) },
      { monitorId: windowEnd, openedAt: at(86_340), resolvedAt: at(86_460) },
      { monitorId: none, openedAt: at(-60), resolvedAt: at(0) },
      { monitorId: none, openedAt: at(93_600), resolvedAt: at(93_660) },
    ],
  });

  const downtime = await listRecordedDowntime(db, end);
  const overlapDowntime = downtime.get(overlap);
  assert.equal(overlapDowntime?.totalMs, 565_000);
  const expectedHours = Array<number>(24).fill(0);
  expectedHours[0] = 420_000;
  expectedHours[11] = 95_000;
  expectedHours[12] = 50_000;
  assert.deepEqual(overlapDowntime?.hourlyMs, expectedHours);
  assert.equal(downtime.get(open)?.hourlyMs.at(-1), 300_000);
  assert.equal(downtime.get(windowEnd)?.hourlyMs.at(-1), 60_000);
  assert.equal(downtime.has(none), false);

  const response = await fetch(`${origin}/`, { headers: operator });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /role="columnheader">Recorded downtime \(24h\)<\/th>/);
  assert.match(html, /role="rowheader">Overlap target<\/th>(?:(?!<\/tr>).)*Recorded downtime \(24h\)<\/span>2 min 25 s/s);
  assert.match(html, /<h2 id="downtime-title">Downtime by hour<\/h2>/);
  assert.match(html, /role="img" aria-label="Recorded downtime by hour for Overlap target\./);
  assert.doesNotMatch(html, /role="img" aria-label="Recorded downtime by hour for No downtime target\./);
  const chart = html.match(/role="img" aria-label="Recorded downtime by hour for Overlap target\.[^"]*".*?<\/li>/s)?.[0];
  assert.equal(chart?.match(/<span title="/g)?.length, 24);
});

async function readForm(dashboard: string, label: string) {
  const response = await fetch(dashboard, { headers: operator });
  assert.equal(response.status, 200);
  const html = await response.text();
  const form = html.split('<form').slice(1).find((part) => part.includes(`aria-label="${label}"`))?.split('</form>')[0];
  assert.ok(form, `Expected form: ${label}`);
  const entities: Record<string, string> = { amp: '&', quot: '"', '#x27': "'", lt: '<', gt: '>' };
  const fields = new FormData();
  for (const [input] of form.matchAll(/<input\b[^>]*>/g)) {
    const name = input.match(/\bname="([^"]+)"/)?.[1];
    const value = input.match(/\bvalue="([^"]*)"/)?.[1] ?? '';
    if (name) fields.append(name, value.replace(/&([^;]+);/g, (entity, key) => entities[key] ?? entity));
  }
  assert.ok([...fields.keys()].some((field) => field.startsWith('$ACTION_')));
  return fields;
}

function applyFields(form: FormData, values: Record<string, string>) {
  const body = new FormData();
  for (const [name, value] of form) body.append(name, value);
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  return body;
}

const registeredName = 'Dashboard target';

test('local dashboard forms register trusted targets and preserve history when editing settings', { timeout: 20_000 }, async () => {
  const { db } = database;
  const headers = { ...operator, Origin: origin };
  const register = await readForm(origin, 'Register monitor');
  const initial = { intervalSeconds: '5', timeoutMs: '10000', failureThreshold: '100' };
  const values = { name: registeredName, url: 'HTTP://127.0.0.1:38001/new-check?q=1', ...initial };
  const submit = (body: FormData, requestHeaders: Record<string, string> = headers) =>
    fetch(origin, { method: 'POST', headers: requestHeaders, body, signal: AbortSignal.timeout(5_000) });
  const count = await db.monitor.count();

  assert.equal((await submit(applyFields(register, values), { Origin: origin })).status, 401);
  assert.match(await (await submit(applyFields(register, values), operator)).text(), /Open the dashboard on the local machine/);
  for (const [fields, message] of [
    [{ url: 'http://other.example/check' }, /origin is not allowed/],
    [{ url: 'http://127.0.0.1:38002/check' }, /origin is not allowed/],
    [{ url: 'http://status.example/check' }, /origin is not allowed/],
    [{ url: 'http://user@127.0.0.1:38001/check' }, /valid HTTP/],
    [{ url: 'http://127.0.0.1:38001/check#' }, /valid HTTP/],
    [{ url: 'ftp://127.0.0.1:38001/check' }, /valid HTTP/],
    [{ url: 'http://:38001/check' }, /valid HTTP/],
    [{ url: `http://127.0.0.1:38001/${'x'.repeat(2048)}` }, /valid HTTP/],
    [{ name: '' }, /Enter a monitor name/],
    [{ name: 'x'.repeat(81) }, /Enter a monitor name/],
    [{ name: ' default ' }, /name is reserved/],
    [{ name: 'default-history-registered' }, /name is reserved/],
    [{ intervalSeconds: '4' }, /stated settings ranges/],
    [{ timeoutMs: '10001' }, /stated settings ranges/],
    [{ failureThreshold: '1.5' }, /stated settings ranges/],
  ] as const) {
    const response = await submit(applyFields(register, { ...values, ...fields }));
    assert.match(await response.text(), message);
  }
  assert.equal(await db.monitor.count(), count);

  const valid = await submit(applyFields(register, values));
  assert.equal(valid.status, 200);
  assert.match(await valid.text(), /Monitor registered/);
  const registered = await db.monitor.findUniqueOrThrow({ where: { name: registeredName } });
  assert.equal(registered.url, 'http://127.0.0.1:38001/new-check?q=1');
  assert.equal(registered.enabled, true);
  assert.equal(registered.intervalSeconds, 5);
  assert.equal(registered.timeoutMs, 10_000);
  assert.equal(registered.failureThreshold, 100);
  const duplicate = await submit(applyFields(register, { ...values, url: 'https://status.example/other' }));
  assert.match(await duplicate.text(), /name already exists/);
  assert.equal(await db.monitor.count(), count + 1);

  const check = await db.check.create({
    data: { monitorId: registered.id, checkedAt: new Date(), latencyMs: 1, success: false, httpStatus: 500 },
  });
  const incident = await db.incident.create({ data: { monitorId: registered.id, openedAt: check.checkedAt } });
  const edit = await readForm(origin, `Edit settings for ${registeredName}`);
  for (const [name, value] of Object.entries(initial)) assert.equal(edit.get(name), value);
  assert.equal(edit.has('name'), false);
  assert.equal(edit.has('url'), false);
  const newSettings = { intervalSeconds: '60', timeoutMs: '100', failureThreshold: '1' };
  const editFields = applyFields(edit, { ...newSettings, name: 'Changed name', url: 'https://status.example/other' });
  assert.equal((await submit(editFields, { Origin: origin })).status, 401);
  const rejected = await submit(editFields, { ...operator, Origin: `https://${new URL(origin).host}` });
  assert.match(await rejected.text(), /Open the dashboard on the local machine/);
  const invalid = await submit(applyFields(edit, { failureThreshold: '0' }));
  assert.match(await invalid.text(), /stated settings ranges/);
  assert.deepEqual(await db.monitor.findUnique({ where: { id: registered.id } }), registered);

  const updated = await submit(editFields);
  assert.equal(updated.status, 200);
  assert.match(await updated.text(), /Monitor settings saved/);
  assert.deepEqual(await db.monitor.findUnique({ where: { id: registered.id } }), {
    ...registered, intervalSeconds: 60, timeoutMs: 100, failureThreshold: 1,
  });
  assert.deepEqual(await db.check.findUnique({ where: { id: check.id } }), check);
  assert.deepEqual(await db.incident.findUnique({ where: { id: incident.id } }), incident);

  const seeded = await db.monitor.create({ data: { name: 'default', url: privateTarget } });
  const archived = await db.monitor.findUnique({ where: { name: 'default-history-99' } }) ??
    await db.monitor.create({ data: { name: 'default-history-99', url: privateTarget, enabled: false } });
  for (const reserved of [seeded, archived]) {
    const response = await submit(applyFields(edit, { monitorId: String(reserved.id), ...newSettings }));
    assert.match(await response.text(), /This monitor is seed-managed/);
    assert.deepEqual(await db.monitor.findUnique({ where: { id: reserved.id } }), reserved);
  }

  const demo = await fetch(`${origin}/demo`);
  const html = await demo.text();
  assertReadOnlyDemo(html);
  assert.doesNotMatch(html, /Dashboard target|new-check/);
  assert.equal((await fetch(`${origin}/demo`, {
    method: 'POST', headers, body: editFields, signal: AbortSignal.timeout(5_000),
  })).status, 405);
});

test('registration fails closed if allowed origins are missing or invalid', { timeout: 20_000 }, async () => {
  const count = await database.db.monitor.count();
  for (const configured of ['', 'http://127.0.0.1:38001, https://status.example/health']) {
    let stop: (() => Promise<void>) | undefined;
    const dashboard = await startDashboard(token, (close) => { stop = close; }, configured);
    try {
      const body = await readForm(dashboard, 'Register monitor');
      body.set('name', 'Unconfigured target');
      body.set('url', privateTarget);
      const response = await fetch(dashboard, {
        method: 'POST', headers: { ...operator, Origin: dashboard }, body, signal: AbortSignal.timeout(5_000),
      });
      assert.match(await response.text(), /Set MONITOR_ALLOWED_ORIGINS/);
      assert.equal(await database.db.monitor.count(), count);
    } finally {
      await stop?.();
    }
  }
});
