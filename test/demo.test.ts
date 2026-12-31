import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTestDatabase } from './database.ts';

const database = createTestDatabase();
const privateTarget = 'http://127.0.0.1:38001/private-verification-target';
let server: ChildProcess | undefined;
let origin: string;

async function actionIds(path: string) {
  const { node, edge } = JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  return [...Object.keys(node), ...Object.keys(edge)];
}

before(async () => {
  database.migrate();
  const ready = Promise.withResolvers<string>();
  const next = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
  server = spawn(process.execPath, [next, 'start', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: database.datasourceUrl },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let startup = '';
  server.stdout?.on('data', (chunk) => {
    startup += chunk;
    const url = startup.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)\s/);
    if (url) ready.resolve(url[1]);
  });
  server.once('error', ready.reject);
  server.once('exit', (code) => ready.reject(new Error(`Next.js exited during startup (${code})`)));
  origin = await ready.promise;
}, { timeout: 20_000 });

after(async () => {
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  await database.close();
});

function assertReadOnlyDemo(html: string) {
  assert.match(html, /Public demo/);
  assert.match(html, /Webhook delivery/);
  assert.match(html, /Unknown/);
  assert.match(html, /HTTP 503/);
  assert.match(html, /Incident timeline/);
  assert.doesNotMatch(html, /<(?:form|button|input)\b|private-verification-target|\$ACTION_/i);
}

test('public demo is exported without scheduling controls or server actions', async () => {
  const html = await readFile(new URL('../demo/out/index.html', import.meta.url), 'utf8');
  assertReadOnlyDemo(html);
  assert.deepEqual(await actionIds('../demo/.next/server/server-reference-manifest.json'), []);
});

test('anonymous requests cannot update scheduling, and the local form action still works', async () => {
  const monitor = await database.db.monitor.create({
    data: { name: 'Private verification monitor', url: privateTarget },
  });
  const [action] = await actionIds('../.next/server/server-reference-manifest.json');
  assert.ok(action, 'Expected a server action in the private dashboard build');
  const enabled = async () => (await database.db.monitor.findUniqueOrThrow({
    where: { id: monitor.id },
  })).enabled;

  const page = await fetch(`${origin}/demo`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assertReadOnlyDemo(html);
  assert.doesNotMatch(html, /Private verification monitor/);
  const submit = (path: string, extraHeaders: Record<string, string> = {}) => fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Next-Action': action, 'Content-Type': 'text/plain', ...extraHeaders },
    body: JSON.stringify([monitor.id, false, null, null]),
  });

  const publicOrigins: Record<string, string>[] = [{}, { Origin: origin }];
  for (const headers of publicOrigins) {
    const publicWrite = await submit('/demo', headers);
    assert.equal(publicWrite.status, 405);
    assert.equal(publicWrite.headers.get('allow'), 'GET, HEAD');
    await publicWrite.text();
    assert.equal(await enabled(), true);
  }

  const localWithoutOrigin = await submit('/');
  assert.match(await localWithoutOrigin.text(), /Open the dashboard on the local machine/);
  assert.equal(await enabled(), true);

  const localOperator = await submit('/', { Origin: origin });
  assert.equal(localOperator.status, 200);
  await localOperator.text();
  assert.equal(await enabled(), false);
  await database.db.monitor.delete({ where: { id: monitor.id } });
});

test('live counts exclude paused and archived monitors while their incident history is paginated', async () => {
  const { db } = database;
  const openedAt = new Date('2029-01-01T10:00:00Z');
  const createMonitor = (name: string, enabled: boolean, success: boolean) => db.monitor.create({
    data: {
      name, enabled, url: privateTarget,
      checks: { create: { success, httpStatus: success ? 200 : 500, checkedAt: openedAt, latencyMs: 5 } },
    },
  });
  await createMonitor('Live target', true, true);
  const paused = await createMonitor('Paused target', false, false);
  const archived = await createMonitor('default-history-99', true, false);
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
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200);
    return response.text();
  };
  const timeline = (html: string) => {
    const list = html.match(/<h2 id="incident-title".*?<ol>(.*?)<\/ol>/s)?.[1];
    assert.ok(list);
    return [...list.matchAll(/Resolved <time datetime="([^"]+)"/gi)].map((match) => match[1]);
  };
  const first = await render('/');
  assert.deepEqual([...first.matchAll(/<dd>(\d+)<\/dd>/g)].map((match) => match[1]), ['1', '0', '0']);
  assert.match(first, />Paused<\/span>/);
  assert.match(first, /Archived/);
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
