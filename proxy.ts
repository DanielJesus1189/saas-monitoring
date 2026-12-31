import { NextResponse, type NextRequest } from 'next/server';
import { dashboardIdentity } from './app/dashboard-auth.ts';

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === '/') {
    const { status } = dashboardIdentity(request.headers.get('authorization'));
    const headers = new Headers({ 'Cache-Control': 'private, no-store' });
    if (status === 'unconfigured') {
      return new Response('Set DASHBOARD_TOKEN or DASHBOARD_TENANTS to valid credentials to enable the private dashboard.', { status: 503, headers });
    }
    if (status === 'unauthorized') {
      headers.set('WWW-Authenticate', 'Basic realm="IncidentHub"');
      return new Response('Operator credentials required.', { status: 401, headers });
    }
    return NextResponse.next({ headers });
  }

  if (request.method === 'GET' || request.method === 'HEAD') return NextResponse.next();
  return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
}

export const config = { matcher: ['/', '/demo/:path*'] };
