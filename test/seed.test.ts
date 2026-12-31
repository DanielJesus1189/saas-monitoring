import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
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
const current = () => db.monitor.findUniqueOrThrow({ where: { name: 'default' } });

before(database.migrate);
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
