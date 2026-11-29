import { NextResponse } from 'next/server.js';

export const config = {
  matcher: '/api/:path*',
};

export function middleware(request: Request): NextResponse {
  const origin = (process.env['INTERNAL_API_ORIGIN'] ?? 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );
  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, origin);
  return NextResponse.rewrite(targetUrl);
}
