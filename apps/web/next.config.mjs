import process from 'node:process';
import { URL } from 'node:url';

function getUploadConnectOrigins() {
  const origins = [];
  const s3Endpoint = process.env.S3_ENDPOINT?.trim();
  if (s3Endpoint) {
    try {
      const parsed = new URL(s3Endpoint);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.push(parsed.origin);
      }
    } catch {
      // Ignore malformed endpoint; API startup env validation enforces strict format
    }
  } else if (process.env.STORAGE_DRIVER === 's3') {
    const bucket = process.env.S3_BUCKET_NAME?.trim() ?? '';
    const region = process.env.S3_REGION?.trim() || 'us-east-1';
    if (/^[a-z0-9.-]+$/i.test(bucket) && /^[a-z0-9-]+$/i.test(region)) {
      origins.push(`https://${bucket}.s3.${region}.amazonaws.com`);
    }
  }
  return origins;
}

function buildContentSecurityPolicy() {
  const scriptSrc = ["'self'", "'unsafe-inline'"];
  if (process.env.NODE_ENV === 'development') {
    scriptSrc.push("'unsafe-eval'");
  }
  const connectSrc = ["'self'", ...getUploadConnectOrigins()];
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
    `connect-src ${connectSrc.join(' ')}`,
  ].join('; ');
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    instrumentationHook: true,
  },
  transpilePackages: ['@orbitdesk/ui', '@orbitdesk/contracts'],
  eslint: {
    ignoreDuringBuilds: true,
  },
  webpack(config) {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    };
    return config;
  },
  async rewrites() {
    const internalApiOrigin = (process.env.INTERNAL_API_ORIGIN ?? 'http://localhost:4000').replace(
      /\/+$/,
      '',
    );

    return [
      {
        source: '/api/:path*',
        destination: `${internalApiOrigin}/api/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Content-Security-Policy', value: buildContentSecurityPolicy() },
        ],
      },
    ];
  },
};

export default nextConfig;
