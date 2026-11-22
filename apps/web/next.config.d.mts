import type { NextConfig } from 'next';

declare const nextConfig: NextConfig & {
  rewrites: NonNullable<NextConfig['rewrites']>;
  headers: NonNullable<NextConfig['headers']>;
};

export default nextConfig;
