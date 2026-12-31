import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test, type TestContext } from 'node:test';
import { Prisma, type Monitor } from '@prisma/client';
import { runCheck } from '../src/check.ts';
import { applyIncidentTransition } from '../src/incidents.ts';
import { createTestDatabase } from './database.ts';

const database = createTestDatabase();
const { db } = database;
before(() => database.migrate());
let status = 200;
const fixture = createServer((_request, response) => response.writeHead(status).end());
fixture.listen(0, '127.0.0.1');
after(async () => {
  const closed = once(fixture.close(), 'close');
  fixture.closeAllConnections();
  await Promise.all([closed, database.close()]);
});
await once(fixture, 'listening');
const address = fixture.address();
assert.ok(address && typeof address !== 'string');
const target = `http://127.0.0.1:${address.port}/`;

async function createMonitor(t: TestContext, failureThreshold?: number) {
  const monitor = await db.monitor.create({
    data: { tenantSlug: 'default', name: randomUUID(), url: target, enabled: false, failureThreshold },
  });
  const where = { monitorId: monitor.id };
  t.after(() => db.$transaction([
    db.incident.deleteMany({ where }),
    db.check.deleteMany({ where }),
    db.monitor.delete({ where: { id: monitor.id } }),
  ]));
  return monitor;
}

function record(monitor: Monitor, httpStatus: number) {
  status = httpStatus;
  return db.$transaction((tx) => runCheck(tx, monitor), { timeout: 15_000 });
}

function history(monitor: Monitor) {
  return db.incident.findMany({ where: { monitorId: monitor.id }, orderBy: { id: 'asc' } });
}

test('two failures followed by success reset the streak', async (t) => {
  const monitor = await createMonitor(t);
  for (const httpStatus of [500, 500, 200, 500, 500]) {
    await record(monitor, httpStatus);
    assert.deepEqual(await history(monitor), []);
  }
});

test('opens on failure three, stays open on failure four, and resolves on success', async (t) => {
  const monitor = await createMonitor(t);
  for (let failure = 0; failure < 2; failure++) {
    await record(monitor, 500);
    assert.deepEqual(await history(monitor), []);
  }

  const third = await record(monitor, 500);
  const open = await history(monitor);
  assert.equal(open.length, 1);
  assert.deepEqual(open[0].openedAt, third.checkedAt);
  assert.equal(open[0].resolvedAt, null);
  await assert.rejects(
    db.incident.create({ data: { monitorId: monitor.id, openedAt: third.checkedAt } }),
    (error) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002',
  );
  await record(monitor, 500);
  assert.deepEqual(await history(monitor), open);

  const recovery = await record(monitor, 200);
  assert.deepEqual(await history(monitor), [{ ...open[0], resolvedAt: recovery.checkedAt }]);
  const alerts = await db.alert.findMany({ where: { incidentId: open[0].id }, orderBy: { event: 'asc' } });
  assert.deepEqual(alerts.map(({ event }) => event), ['OPENED', 'RESOLVED']);
  await assert.rejects(
    db.alert.create({ data: { incidentId: open[0].id, event: 'OPENED' } }),
    (error) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002',
  );
});

test('replaying the same check leaves incident history unchanged', async (t) => {
  const monitor = await createMonitor(t);
  await record(monitor, 500);
  await record(monitor, 500);
  const trigger = await record(monitor, 500);
  const open = await history(monitor);
  assert.equal(open.length, 1);
  await db.$transaction((tx) => applyIncidentTransition(tx, trigger, monitor.failureThreshold));
  assert.deepEqual(await history(monitor), open);

  const recovery = await record(monitor, 200);
  await db.$transaction(async (tx) => {
    await applyIncidentTransition(tx, trigger, monitor.failureThreshold);
    await applyIncidentTransition(tx, recovery, monitor.failureThreshold);
  });
  const resolved = { ...open[0], resolvedAt: recovery.checkedAt };
  assert.deepEqual(await history(monitor), [resolved]);
  assert.equal(await db.alert.count({ where: { incidentId: resolved.id } }), 2);

  await record(monitor, 500);
  await record(monitor, 500);
  await record(monitor, 500);
  const newHistory = await history(monitor);
  assert.equal(newHistory.length, 2);
  assert.equal(newHistory[1].resolvedAt, null);
  await db.$transaction((tx) => applyIncidentTransition(tx, recovery, monitor.failureThreshold));
  assert.deepEqual(await history(monitor), newHistory);
});

test('uses each monitor’s failure threshold and resolves on success', async (t) => {
  const immediate = await createMonitor(t, 1);
  const slow = await createMonitor(t, 4);
  await record(immediate, 500);
  assert.equal((await history(immediate)).length, 1);
  for (let failure = 0; failure < 3; failure++) {
    await record(slow, 500);
    assert.deepEqual(await history(slow), []);
  }
  await record(slow, 500);
  const [incident] = await history(slow);
  assert.equal(incident.resolvedAt, null);
  const recovery = await record(slow, 200);
  assert.deepEqual(await history(slow), [{ ...incident, resolvedAt: recovery.checkedAt }]);
});

test('rolling back the third check also rolls back the incident', async (t) => {
  const monitor = await createMonitor(t);
  await record(monitor, 500);
  await record(monitor, 500);
  await assert.rejects(db.$transaction(async (tx) => {
    await runCheck(tx, monitor);
    assert.equal(await tx.incident.count({ where: { monitorId: monitor.id } }), 1);
    assert.equal(await tx.alert.count({ where: { incident: { monitorId: monitor.id } } }), 1);
    throw new Error('forced rollback');
  }), /forced rollback/);
  assert.equal(await db.check.count({ where: { monitorId: monitor.id } }), 2);
  assert.deepEqual(await history(monitor), []);
  assert.equal(await db.alert.count({ where: { incident: { monitorId: monitor.id } } }), 0);
});
