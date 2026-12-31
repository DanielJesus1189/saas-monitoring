import { timingSafeEqual } from 'node:crypto';

export function dashboardAuthStatus(authorization: string | null) {
  const token = process.env.DASHBOARD_TOKEN;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return 'unconfigured';

  const expected = Buffer.from(`operator:${token}`, 'ascii').toString('base64');
  const supplied = /^Basic +([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '')?.[1];
  if (!supplied || supplied.length !== expected.length) return 'unauthorized';

  return timingSafeEqual(Buffer.from(supplied, 'ascii'), Buffer.from(expected, 'ascii'))
    ? 'authorized'
    : 'unauthorized';
}
