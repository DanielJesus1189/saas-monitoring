import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { deliverDueAlert } from './alerts.ts';
import { configureEmailSender } from './email.ts';
import { runDueChecks } from './scheduler.ts';

const db = new PrismaClient();
const shutdown = new AbortController();
const stop = () => shutdown.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

async function poll(work: () => Promise<void>) {
  while (!shutdown.signal.aborted) {
    await work();
    try {
      await delay(1_000, undefined, { signal: shutdown.signal });
    } catch (error) {
      if (!shutdown.signal.aborted) throw error;
    }
  }
}

try {
  const send = configureEmailSender(process.env);
  const loops = [poll(() => runDueChecks(db, { signal: shutdown.signal }))];
  if (send) loops.push(poll(() => deliverDueAlert(db, send)));
  try {
    await Promise.all(loops);
  } finally {
    stop();
    await Promise.allSettled(loops);
  }
} finally {
  await db.$disconnect();
}
