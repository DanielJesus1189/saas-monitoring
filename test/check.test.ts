import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { runCheck } from '../src/check.ts';
import { createTestDatabase } from './database.ts';
import { createFixture } from './fixture.ts';

const database = createTestDatabase();
const { db } = database;
before(() => database.migrate());
const fixture = createFixture();
const requests: string[] = [];
fixture.on('request', (request) => requests.push(`${request.method} ${request.url}`));
fixture.listen(0, '127.0.0.1');
after(async () => {
  const closed = new Promise<void>((resolve, reject) => {
    fixture.close((error) => error ? reject(error) : resolve());
    fixture.closeAllConnections();
  });
  await Promise.all([closed, database.close()]);
});
await once(fixture, 'listening');
const address = fixture.address();
assert.ok(address && typeof address !== 'string');

const cases = [
  { path: '/', httpStatus: 200, error: null, success: true },
  { path: '/error', httpStatus: 500, error: null, success: false },
  { path: '/timeout', httpStatus: null, error: 'Request timed out after 5 seconds', success: false },
  { path: '/timeout', timeoutMs: 200, httpStatus: null, error: 'Request timed out after 0.2 seconds', success: false },
  { path: '/redirect', httpStatus: 302, error: null, success: false },
];

for (const { path, timeoutMs, ...expected } of cases) {
  const label = timeoutMs === undefined ? path : `${path} with a ${timeoutMs} ms timeout`;
  test(`persists the result for GET ${label}`, { timeout: 15_000 }, async () => {
    const monitor = await db.monitor.create({
      data: { tenantSlug: 'default', name: randomUUID(), url: `http://127.0.0.1:${address.port}${path}`, enabled: false, timeoutMs },
    });

    try {
      const requestCount = requests.length;
      const started = Date.now();
      await db.$transaction((tx) => runCheck(tx, monitor), { timeout: 15_000 });
      const checks = await db.check.findMany({ where: { monitorId: monitor.id } });
      assert.equal(checks.length, 1);
      const [{ httpStatus, error, success, checkedAt, latencyMs }] = checks;
      assert.deepEqual({ httpStatus, error, success }, expected);
      assert.ok(checkedAt.getTime() >= started && checkedAt.getTime() <= Date.now());
      assert.ok(latencyMs >= (path === '/timeout' ? monitor.timeoutMs - 100 : 0));
      assert.deepEqual(requests.slice(requestCount), [`GET ${path}`]);
    } finally {
      await db.$transaction([
        db.check.deleteMany({ where: { monitorId: monitor.id } }),
        db.monitor.delete({ where: { id: monitor.id } }),
      ]);
    }
  });
}
