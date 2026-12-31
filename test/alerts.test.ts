import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { deliverDueAlert, type AlertMessage } from '../src/alerts.ts';
import { createTestDatabase } from './database.ts';

const database = createTestDatabase();
const { db, datasourceUrl } = database;
const initialTime = Date.UTC(2030, 0, 1);

before(() => database.migrate());
after(database.close);

test('retries with a stable message ID after restart and delivers both events once', async () => {
  let time = initialTime;
  const now = () => new Date(time);
  const incident = await db.incident.create({
    data: {
      monitor: { create: { tenantSlug: 'default', name: 'Retry target', url: 'http://127.0.0.1/' } },
      openedAt: now(),
    },
  });
  const opened = await db.alert.create({
    data: { event: 'OPENED', incidentId: incident.id, nextAttemptAt: now() },
  });
  const messages: AlertMessage[] = [];
  const send = async (message: AlertMessage) => {
    messages.push(message);
    if (messages.length <= 2) throw new Error('Temporary SMTP failure');
  };
  const stored = () => db.alert.findUniqueOrThrow({ where: { id: opened.id } });

  await deliverDueAlert(db, send, now);
  assert.equal((await stored()).sentAt, null);
  assert.equal((await stored()).nextAttemptAt.getTime(), initialTime + 30_000);

  time += 1;
  const resolvedAt = now();
  const resolved = await db.incident.update({
    where: { id: incident.id },
    data: { resolvedAt, alerts: { create: { event: 'RESOLVED', nextAttemptAt: resolvedAt } } },
    include: { alerts: { where: { event: 'RESOLVED' } } },
  });

  const restarted = new PrismaClient({ datasourceUrl });
  try {
    time = initialTime + 29_999;
    await deliverDueAlert(restarted, send, now);
    assert.equal(messages.length, 1);
    time += 1;
    await deliverDueAlert(restarted, send, now);
    assert.equal(messages.length, 2);
    assert.equal((await stored()).nextAttemptAt.getTime(), time + 60_000);
    await deliverDueAlert(restarted, send, now);
    assert.equal(messages.length, 2);
    time += 60_000;
    await deliverDueAlert(restarted, send, now);
    assert.equal((await stored()).attempts, 3);
    assert.deepEqual((await stored()).sentAt, now());
    const openingMessage = {
      id: opened.id, incidentId: incident.id, event: 'OPENED',
      monitorName: 'Retry target', occurredAt: incident.openedAt,
    };
    assert.deepEqual(messages, [openingMessage, openingMessage, openingMessage]);

    await deliverDueAlert(restarted, send, now);
    await deliverDueAlert(restarted, send, now);
    assert.equal(messages.length, 4);
    assert.deepEqual(messages[3], {
      ...openingMessage, id: resolved.alerts[0].id, event: 'RESOLVED', occurredAt: resolvedAt,
    });
  } finally {
    await restarted.$disconnect();
  }
});

test('the sender delivers a non-default tenant alert and a concurrent worker skips it while in flight', { timeout: 15_000 }, async () => {
  const now = () => new Date(initialTime);
  const created = await db.alert.create({
    data: {
      event: 'OPENED',
      nextAttemptAt: now(),
      incident: {
        create: {
          monitor: {
            create: {
              tenant: { create: { slug: 'other-team' } },
              name: 'Contended target',
              url: 'http://127.0.0.1/',
            },
          },
          openedAt: now(),
        },
      },
    },
  });
  await db.incident.update({
    where: { id: created.incidentId },
    data: { resolvedAt: now(), alerts: { create: { event: 'RESOLVED', nextAttemptAt: now() } } },
  });
  const started = Promise.withResolvers<AlertMessage>();
  const release = Promise.withResolvers<void>();
  const first = deliverDueAlert(db, async (message) => {
    started.resolve(message);
    await release.promise;
  }, now);

  try {
    assert.deepEqual(await Promise.race([
      started.promise, first.then(() => assert.fail('Expected a pending delivery')),
    ]), {
      id: created.id, incidentId: created.incidentId, event: 'OPENED',
      monitorName: 'Contended target', occurredAt: now(),
    });
    const unexpected: AlertMessage[] = [];
    await deliverDueAlert(db, async (message) => { unexpected.push(message); }, now);
    assert.deepEqual(unexpected, []);
  } finally {
    release.resolve();
    await first;
  }
  const delivered = await db.alert.findUniqueOrThrow({ where: { id: created.id } });
  assert.deepEqual(delivered.sentAt, now());
  assert.equal(delivered.attempts, 1);
});
