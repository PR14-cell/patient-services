/** @type {import('next').NextConfig} */
const internalApiUrl = (process.env.INTERNAL_API_URL || 'http://backend:8000').replace(/\/+$/, '');

const nextConfig = {
  output: process.env.DOCKER_BUILD ? 'standalone' : undefined,
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    cpus: 1,
  },
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${internalApiUrl}/api/v1/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
