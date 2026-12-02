import { afterEach, describe, expect, it } from 'vitest';
import nextConfig from '../next.config.mjs';

describe('apps/web next.config.mjs', () => {
  const originalInternalApiOrigin = process.env['INTERNAL_API_ORIGIN'];
  const originalS3Endpoint = process.env['S3_ENDPOINT'];
  const originalStorageDriver = process.env['STORAGE_DRIVER'];
  const originalS3BucketName = process.env['S3_BUCKET_NAME'];
  const originalS3Region = process.env['S3_REGION'];

  function restoreEnvVar(key: string, value: string | undefined): void {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }

  afterEach(() => {
    restoreEnvVar('INTERNAL_API_ORIGIN', originalInternalApiOrigin);
    restoreEnvVar('S3_ENDPOINT', originalS3Endpoint);
    restoreEnvVar('STORAGE_DRIVER', originalStorageDriver);
    restoreEnvVar('S3_BUCKET_NAME', originalS3BucketName);
    restoreEnvVar('S3_REGION', originalS3Region);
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

  it('includes baseline security headers and strict Content-Security-Policy on /:path*', async () => {
    Reflect.deleteProperty(process.env, 'S3_ENDPOINT');
    Reflect.deleteProperty(process.env, 'STORAGE_DRIVER');
    Reflect.deleteProperty(process.env, 'S3_BUCKET_NAME');

    const headerRules = await nextConfig.headers();
    expect(headerRules).toHaveLength(1);
    expect(headerRules[0]?.source).toBe('/:path*');

    const headers = headerRules[0]?.headers ?? [];
    expect(headers).toEqual(
      expect.arrayContaining([
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ]),
    );

    const cspHeader = headers.find((h) => h.key === 'Content-Security-Policy');
    expect(cspHeader).toBeDefined();
    expect(cspHeader?.value).toContain("default-src 'self'");
    expect(cspHeader?.value).toContain("base-uri 'self'");
    expect(cspHeader?.value).toContain("form-action 'self'");
    expect(cspHeader?.value).toContain("frame-ancestors 'none'");
    expect(cspHeader?.value).toContain("object-src 'none'");
    expect(cspHeader?.value).toContain("script-src 'self' 'unsafe-inline'");
    expect(cspHeader?.value).not.toContain("'unsafe-eval'");
    expect(cspHeader?.value).toContain("style-src 'self' 'unsafe-inline'");
    expect(cspHeader?.value).toContain("connect-src 'self'");
  });

  it('allows configured S3_ENDPOINT origin in CSP connect-src and ignores invalid values', async () => {
    process.env['S3_ENDPOINT'] = 'http://localhost:9000/custom-path';
    const withEndpoint = await nextConfig.headers();
    const cspWithEndpoint = withEndpoint[0]?.headers.find(
      (h) => h.key === 'Content-Security-Policy',
    );
    expect(cspWithEndpoint?.value).toContain("connect-src 'self' http://localhost:9000");

    process.env['S3_ENDPOINT'] = 'javascript:alert(1)';
    const withInvalid = await nextConfig.headers();
    const cspWithInvalid = withInvalid[0]?.headers.find((h) => h.key === 'Content-Security-Policy');
    expect(cspWithInvalid?.value).toContain("connect-src 'self'");
    expect(cspWithInvalid?.value).not.toContain('javascript:');
  });
});
