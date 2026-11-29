import { afterEach, describe, expect, it } from 'vitest';
import nextConfig from '../next.config.mjs';

describe('apps/web next.config.mjs', () => {
  const originalInternalApiOrigin = process.env['INTERNAL_API_ORIGIN'];

  afterEach(() => {
    if (originalInternalApiOrigin === undefined) {
      Reflect.deleteProperty(process.env, 'INTERNAL_API_ORIGIN');
    } else {
      process.env['INTERNAL_API_ORIGIN'] = originalInternalApiOrigin;
    }
  });

  it('rewrites /api/:path* to http://localhost:4000/api/:path* by default', async () => {
    Reflect.deleteProperty(process.env, 'INTERNAL_API_ORIGIN');
    const rewrites = await nextConfig.rewrites();

    expect(rewrites).toEqual([
      {
        source: '/api/:path*',
        destination: 'http://localhost:4000/api/:path*',
      },
    ]);
  });

  it('respects INTERNAL_API_ORIGIN and strips trailing slashes', async () => {
    process.env['INTERNAL_API_ORIGIN'] = 'http://api.internal:4500/';
    const rewrites = await nextConfig.rewrites();

    expect(rewrites).toEqual([
      {
        source: '/api/:path*',
        destination: 'http://api.internal:4500/api/:path*',
      },
    ]);
  });

  it('enables standalone output and experimental.instrumentationHook', () => {
    expect(nextConfig.output).toBe('standalone');
    expect(nextConfig.experimental).toEqual({
      instrumentationHook: true,
    });
  });

  it('includes baseline security headers on /:path*', async () => {
    const headerRules = await nextConfig.headers();

    expect(headerRules).toEqual([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ]);
  });
});
