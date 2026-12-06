import { afterEach, describe, expect, it } from 'vitest';
import nextConfig from '../next.config.mjs';
import { middleware } from './middleware.js';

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

  it('enables standalone output', () => {
    expect(nextConfig.output).toBe('standalone');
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

    const policy = middleware(new Request('http://localhost:3000/login')).headers.get(
      'Content-Security-Policy',
    );
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("connect-src 'self'");
  });

  it('allows the S3_ENDPOINT set at runtime and ignores invalid schemes', () => {
    const request = new Request('http://localhost:3000/login');
    process.env['S3_ENDPOINT'] = 'http://localhost:9000/custom-path';
    const withEndpoint = middleware(request).headers.get('Content-Security-Policy');
    expect(withEndpoint).toContain("connect-src 'self' http://localhost:9000");

    process.env['S3_ENDPOINT'] = 'javascript:alert(1)';
    const withInvalid = middleware(request).headers.get('Content-Security-Policy');
    expect(withInvalid).toContain("connect-src 'self'");
    expect(withInvalid).not.toContain('javascript:');
  });

  it('allows the regional AWS S3 bucket set at runtime', () => {
    Reflect.deleteProperty(process.env, 'S3_ENDPOINT');
    process.env['STORAGE_DRIVER'] = 's3';
    process.env['S3_BUCKET_NAME'] = 'orbitdesk-attachments';
    process.env['S3_REGION'] = 'eu-west-1';

    const policy = middleware(new Request('http://localhost:3000/login')).headers.get(
      'Content-Security-Policy',
    );
    expect(policy).toContain(
      "connect-src 'self' https://orbitdesk-attachments.s3.eu-west-1.amazonaws.com",
    );
  });
});
