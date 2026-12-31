import { PrismaClient, type Monitor } from '@prisma/client';
import { runCheck } from './check.ts';
import { monitorName } from './monitor.ts';
import { defaultTenantSlug } from './tenant.ts';

if (process.argv.length !== 2) {
  throw new Error('Run npm run check using the seeded monitor.');
}

const db = new PrismaClient();
try {
  const check = await db.$transaction(async (tx) => {
    const [monitor] = await tx.$queryRaw<Monitor[]>`
      SELECT * FROM "Monitor" WHERE "tenantSlug" = ${defaultTenantSlug} AND "name" = ${monitorName}
      FOR NO KEY UPDATE SKIP LOCKED
    `;
    if (!monitor) {
      throw new Error('The default monitor is missing or busy. Seed it if needed, or retry shortly.');
    }
    return runCheck(tx, monitor);
  }, { timeout: 15_000 });
  console.log(JSON.stringify(check));
} finally {
  await db.$disconnect();
}
