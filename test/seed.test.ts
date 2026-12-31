import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createTestDatabase } from './database.ts';
import { createFixture } from './fixture.ts';

const database = createTestDatabase();
const { db, datasourceUrl } = database;
const run = promisify(execFile);
const command = (script: string, url?: string, settings: Record<string, string> = {}) =>
  run(process.execPath, [fileURLToPath(new URL(`../src/${script}.ts`, import.meta.url))], {
    env: {
      ...process.env, DATABASE_URL: datasourceUrl, MONITOR_URL: url,
      MONITOR_INTERVAL_SECONDS: '', MONITOR_TIMEOUT_MS: '', MONITOR_FAILURE_THRESHOLD: '', ...settings,
    },
  });
const current = () => db.monitor.findUniqueOrThrow({ where: { tenantSlug_name: { tenantSlug: 'default', name: 'default' } } });

before(() => database.migrate());
after(database.close);

test('switches targets without sharing history and reseeds a URL idempotently', async (t) => {
  const fixture = createFixture();
  fixture.listen(0, '127.0.0.1');
  t.after(async () => {
    const closed = once(fixture.close(), 'close');
    fixture.closeAllConnections();
    await closed;
  });
  await once(fixture, 'listening');
  const address = fixture.address();
  assert.ok(address && typeof address !== 'string');
  const targetA = `http://127.0.0.1:${address.port}/error`;
  const targetB = `http://127.0.0.1:${address.port}/missing`;

  await command('seed', targetA);
  const first = await current();
  assert.deepEqual([first.intervalSeconds, first.timeoutMs, first.failureThreshold], [60, 5000, 3]);
  await command('cli');
  await command('cli');

  await command('seed', targetB);
  const second = await current();
  assert.notEqual(second.id, first.id);
  assert.equal(second.url, targetB);
  const archived = await db.monitor.findUniqueOrThrow({ where: { id: first.id } });
  assert.equal(archived.url, targetA);
  assert.equal(archived.enabled, false);
  assert.equal(await db.check.count({ where: { monitorId: first.id, success: false } }), 2);
  assert.equal(await db.check.count({ where: { monitorId: second.id } }), 0);

  await command('cli');
  assert.equal(await db.check.count({ where: { monitorId: second.id, httpStatus: 404 } }), 1);
  assert.equal(await db.incident.count(), 0);

  const paused = await db.monitor.update({ where: { id: second.id }, data: { enabled: false } });
  await command('seed', targetB);
  assert.deepEqual(await current(), paused);
  await command('seed', targetA);
  assert.equal((await current()).id, first.id);
  assert.equal((await current()).enabled, true);
  assert.equal(await db.monitor.count(), 2);
  assert.equal(await db.check.count({ where: { monitorId: first.id } }), 2);
});

test('applies bounded settings to one target and preserves omitted settings on reseed', async () => {
  const url = 'http://127.0.0.1/configured';
  await command('seed', url, {
    MONITOR_INTERVAL_SECONDS: '15', MONITOR_TIMEOUT_MS: '750', MONITOR_FAILURE_THRESHOLD: '2',
  });
  const configured = await current();
  assert.deepEqual([configured.intervalSeconds, configured.timeoutMs, configured.failureThreshold], [15, 750, 2]);
  await command('seed', url, { MONITOR_TIMEOUT_MS: '10000' });
  const updated = await current();
  assert.deepEqual(updated, { ...configured, timeoutMs: 10000 });

  for (const [name, value] of [
    ['MONITOR_INTERVAL_SECONDS', '4'],
    ['MONITOR_TIMEOUT_MS', '10001'],
    ['MONITOR_FAILURE_THRESHOLD', '1.5'],
  ]) {
    await assert.rejects(command('seed', url, { [name]: value }), new RegExp(`${name} must be an integer`));
  }
  for (const data of [{ intervalSeconds: 86401 }, { timeoutMs: 99 }, { failureThreshold: 0 }]) {
    await assert.rejects(db.monitor.update({ where: { id: configured.id }, data }), /check constraint/i);
  }
  assert.deepEqual(await current(), updated);
});

test('seed and CLI select only the default tenant when monitor names overlap', async (t) => {
  const fixture = createFixture();
  fixture.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve) => fixture.close(() => resolve())));
  await once(fixture, 'listening');
  const address = fixture.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/`;
  const other = await db.monitor.create({
    data: { tenant: { create: { slug: 'other-team' } }, name: 'default', url },
  });
  const archived = await db.monitor.create({
    data: { tenantSlug: other.tenantSlug, name: 'default-history-foreign', url, enabled: false },
  });
  await command('seed', url);
  const selected = await current();
  assert.equal(selected.url, url);
  await command('cli');
  assert.equal(await db.check.count({ where: { monitorId: selected.id } }), 1);
  assert.equal(await db.check.count({ where: { monitorId: other.id } }), 0);
  assert.deepEqual(await db.monitor.findUnique({ where: { id: other.id } }), other);
  assert.deepEqual(await db.monitor.findUnique({ where: { id: archived.id } }), archived);
});

test('migration backfills existing monitors without changing their history', async (t) => {
  const legacy = createTestDatabase();
  t.after(legacy.close);
  const staged = await mkdtemp(join(tmpdir(), 'incidenthub-migration-'));
  t.after(() => rm(staged, { recursive: true, force: true }));
  const source = fileURLToPath(new URL('../prisma/', import.meta.url));
  await cp(source, staged, {
    recursive: true,
    filter: (path) => {
      const name = basename(path);
      return !/^\d{14}_/.test(name) || name <= '20261231000000_monitor_settings';
    },
  });
  legacy.migrate(join(staged, 'schema.prisma'));
  const archivedName = 'default-history-1';
  const url = 'http://127.0.0.1/legacy';
  const [monitor] = await legacy.db.$queryRaw<{ id: number }[]>`
    INSERT INTO "Monitor" ("name", "url", "enabled", "intervalSeconds")
    VALUES (${archivedName}, ${url}, false, 120) RETURNING id
  `;
  const checkedAt = new Date('2026-01-01T10:00:00Z');
  const check = await legacy.db.check.create({
    data: { monitorId: monitor.id, checkedAt, latencyMs: 42, httpStatus: 500, success: false },
  });
  const incident = await legacy.db.incident.create({ data: { monitorId: monitor.id, openedAt: checkedAt } });
  const alert = await legacy.db.alert.create({ data: { incidentId: incident.id, event: 'OPENED', attempts: 2 } });

  legacy.migrate();
  const stored = await legacy.db.monitor.findUniqueOrThrow({
    where: { tenantSlug_name: { tenantSlug: 'default', name: archivedName } },
    include: { checks: true, incidents: { include: { alerts: true } } },
  });
  assert.equal(stored.id, monitor.id);
  assert.equal(stored.url, url);
  assert.equal(stored.enabled, false);
  assert.equal(stored.intervalSeconds, 120);
  assert.deepEqual(stored.checks, [check]);
  assert.deepEqual(stored.incidents, [{ ...incident, alerts: [alert] }]);
});
