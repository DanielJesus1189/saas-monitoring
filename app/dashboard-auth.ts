import 'server-only';

import { timingSafeEqual } from 'node:crypto';
import { defaultTenantSlug } from '../src/tenant.ts';

function validToken(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && !/[^0-9a-f]/.test(value);
}

function dashboardCredentials() {
  const credentials = new Map<string, { token: string; tenantSlug: string }>();
  const tokens = new Set<string>();
  const defaultToken = process.env.DASHBOARD_TOKEN;
  if (defaultToken) {
    if (!validToken(defaultToken)) return;
    credentials.set('operator', { token: defaultToken, tenantSlug: defaultTenantSlug });
    tokens.add(defaultToken);
  }

  const configured = process.env.DASHBOARD_TENANTS;
  if (configured) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(configured);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const entries = Object.entries(parsed);
    // JSON.parse keeps only the last copy of a key. Count keys in the original JSON too.
    const keyCount = [...configured.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/gs)].filter((match) => match[1]).length;
    if (keyCount !== entries.length) return;

    for (const [tenantSlug, token] of entries) {
      if (tenantSlug === defaultTenantSlug || tenantSlug.length > 63 ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantSlug) || !validToken(token) || tokens.has(token)) return;
      credentials.set('operator@' + tenantSlug, { token, tenantSlug });
      tokens.add(token);
    }
  }
  if (credentials.size) return credentials;
}

type DashboardIdentity = { status: 'unconfigured' } | { status: 'unauthorized' } |
  { status: 'authorized'; tenantSlug: string };

export function dashboardIdentity(authorization: string | null): DashboardIdentity {
  const credentials = dashboardCredentials();
  if (!credentials) return { status: 'unconfigured' };

  const encoded = /^Basic +([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '')?.[1];
  if (!encoded) return { status: 'unauthorized' };
  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.toString('base64') !== encoded) return { status: 'unauthorized' };
  const [username, token, extra] = decoded.toString('utf8').split(':');
  const credential = credentials.get(username);
  if (!credential || !validToken(token) || extra !== undefined ||
      !timingSafeEqual(Buffer.from(token, 'ascii'), Buffer.from(credential.token, 'ascii'))) {
    return { status: 'unauthorized' };
  }
  return { status: 'authorized', tenantSlug: credential.tenantSlug };
}
