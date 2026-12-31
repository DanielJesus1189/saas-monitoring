import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

export function createTestDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl);
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const url = new URL(databaseUrl);
  url.searchParams.set('schema', schema);
  const datasourceUrl = url.href;
  const db = new PrismaClient({ datasourceUrl });

  return {
    db,
    datasourceUrl,
    migrate(schemaPath?: string) {
      const prisma = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));
      execFileSync(process.execPath, [prisma, 'migrate', 'deploy', ...(schemaPath ? ['--schema', schemaPath] : [])], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { ...process.env, DATABASE_URL: datasourceUrl },
      });
    },
    async close() {
      try {
        // The identifier consists of a fixed prefix and generated hex digits.
        await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await db.$disconnect();
      }
    },
  };
}
