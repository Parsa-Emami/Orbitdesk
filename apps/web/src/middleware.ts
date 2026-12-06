import { NextResponse } from 'next/server.js';

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};

function getUploadConnectOrigin(): string | undefined {
  const endpoint = process.env['S3_ENDPOINT']?.trim();
  if (endpoint) {
    try {
      const url = new URL(endpoint);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined;
    } catch {
      // The API validates the endpoint at startup.
      return undefined;
    }
  }
  if (process.env['STORAGE_DRIVER'] === 's3') {
    const bucket = process.env['S3_BUCKET_NAME']?.trim() ?? '';
    const region = process.env['S3_REGION']?.trim() || 'us-east-1';
    if (/^[a-z0-9.-]+$/i.test(bucket) && /^[a-z0-9-]+$/i.test(region)) {
      return `https://${bucket}.s3.${region}.amazonaws.com`;
    }
  }
  return undefined;
}

function buildContentSecurityPolicy(): string {
  const scriptSrc = ["'self'", "'unsafe-inline'"];
  if (process.env['NODE_ENV'] === 'development') {
    scriptSrc.push("'unsafe-eval'");
  }
  const uploadOrigin = getUploadConnectOrigin();
  const connectSrc = uploadOrigin ? `'self' ${uploadOrigin}` : "'self'";
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${connectSrc}`,
  ].join('; ');
}

export function middleware(request: Request): NextResponse {
  const incomingUrl = new URL(request.url);
  if (incomingUrl.pathname !== '/api' && !incomingUrl.pathname.startsWith('/api/')) {
    const response = NextResponse.next();
    response.headers.set('Content-Security-Policy', buildContentSecurityPolicy());
    return response;
  }
  const origin = (process.env['INTERNAL_API_ORIGIN'] ?? 'http://localhost:4000').replace(
    /\/+$/,
    '',
  );
  const targetUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, origin);
  return NextResponse.rewrite(targetUrl);
}
