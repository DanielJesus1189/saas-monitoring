import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { runDueChecks } from '../src/scheduler.ts';
import { createTestDatabase } from './database.ts';

const database = createTestDatabase();
const { db, datasourceUrl } = database;

let target: string;
let waitForResponse: Promise<void> | undefined;
let onRequest: (() => void) | undefined;
let requests: number;
const fixture = createServer((_request, response) => {
  requests += 1;
  onRequest?.();
  if (waitForResponse) {
    void waitForResponse.then(() => response.writeHead(200).end());
    return;
  }
  response.writeHead(200).end();
});

before(async () => {
  database.migrate();
  fixture.listen(0, '127.0.0.1');
  await once(fixture, 'listening');
  const address = fixture.address();
  assert.ok(address && typeof address !== 'string');
  target = `http://127.0.0.1:${address.port}/`;
});

beforeEach(async () => {
  requests = 0;
  await db.$transaction([db.incident.deleteMany(), db.check.deleteMany(), db.monitor.deleteMany()]);
});

after(async () => {
  if (fixture.listening) {
    const closed = once(fixture.close(), 'close');
    fixture.closeAllConnections();
    await closed;
  }
  await database.close();
});

test('preserves the due time across restart and skips paused monitors', async () => {
  const start = Date.UTC(2030, 0, 1);
  let time = start;
  const clock = { now: () => new Date(time) };
  const { id } = await db.monitor.create({
    data: { tenantSlug: 'default', name: 'scheduled', url: target, nextCheckAt: clock.now() },
  });
  const dueTime = async () => {
    const monitor = await db.monitor.findUniqueOrThrow({ where: { id } });
    return monitor.nextCheckAt.getTime();
  };

  const firstWorker = new PrismaClient({ datasourceUrl });
  try {
    await runDueChecks(firstWorker, clock);
  } finally {
    await firstWorker.$disconnect();
  }
  assert.equal(requests, 1);
  assert.equal(await dueTime(), start + 60_000);

  const restartedWorker = new PrismaClient({ datasourceUrl });
  try {
    time = start + 59_999;
    await runDueChecks(restartedWorker, clock);
    assert.equal(requests, 1);

    time = start + 60_000;
    await runDueChecks(restartedWorker, clock);
    assert.equal(requests, 2);
    assert.equal(await dueTime(), start + 120_000);

    await db.monitor.update({ where: { id }, data: { enabled: false } });
    time = start + 181_000;
    await runDueChecks(restartedWorker, clock);
    assert.equal(requests, 2);
    assert.equal(await dueTime(), start + 120_000);

    await db.monitor.update({ where: { id }, data: { enabled: true } });
    await runDueChecks(restartedWorker, clock);
    assert.equal(requests, 3);
    assert.equal(await dueTime(), time + 60_000);
    assert.equal(await db.check.count({ where: { monitorId: id, success: true } }), 3);
  } finally {
    await restartedWorker.$disconnect();
  }
});

test('a concurrent worker skips a monitor while its request is in flight', { timeout: 15_000 }, async () => {
  const now = new Date(Date.UTC(2030, 0, 1));
  const clock = { now: () => now };
  const { id } = await db.monitor.create({
    data: { tenantSlug: 'default', name: 'contended', url: target, nextCheckAt: now },
  });
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onRequest = arrived.resolve;
  waitForResponse = release.promise;

  const otherWorker = new PrismaClient({ datasourceUrl });
  const first = runDueChecks(db, clock);
  try {
    await Promise.race([arrived.promise, first.then(() => assert.fail('Expected a request'))]);
    await runDueChecks(otherWorker, clock);
    assert.equal(requests, 1);
    assert.equal(await db.check.count({ where: { monitorId: id } }), 0);
  } finally {
    release.resolve();
    onRequest = undefined;
    waitForResponse = undefined;
    await Promise.all([first, otherWorker.$disconnect()]);
  }
  assert.equal(await db.check.count({ where: { monitorId: id, success: true } }), 1);
  assert.equal(requests, 1);
});

test('uses independent check intervals for monitors across tenants due at the same time', async () => {
  const start = Date.UTC(2030, 0, 1);
  let time = start;
  const clock = { now: () => new Date(time) };
  await db.tenant.create({ data: { slug: 'other-team' } });
  await db.monitor.createMany({
    data: [
      { tenantSlug: 'default', name: 'fast', url: target, nextCheckAt: clock.now(), intervalSeconds: 10 },
      { tenantSlug: 'other-team', name: 'slow', url: target, nextCheckAt: clock.now(), intervalSeconds: 90 },
    ],
  });
  await runDueChecks(db, clock);
  assert.equal(requests, 2);
  time += 10_000;
  await runDueChecks(db, clock);
  assert.equal(requests, 3);
  const monitors = await db.monitor.findMany({
    orderBy: { name: 'asc' },
    select: { nextCheckAt: true, _count: { select: { checks: { where: { success: true } } } } },
  });
  assert.deepEqual(monitors.map(({ nextCheckAt }) => nextCheckAt.getTime()), [start + 20_000, start + 90_000]);
  assert.deepEqual(monitors.map(({ _count }) => _count.checks), [2, 1]);
});
