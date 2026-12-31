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

  const command = (script: string, url?: string) =>
    run(process.execPath, [fileURLToPath(new URL(`../src/${script}.ts`, import.meta.url))], {
      env: { ...process.env, DATABASE_URL: datasourceUrl, MONITOR_URL: url },
    });
  const current = () => db.monitor.findUniqueOrThrow({ where: { name: 'default' } });

  await command('seed', targetA);
  const first = await current();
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
