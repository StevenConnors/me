const { withSentryConfig } = require('@sentry/nextjs/config')
const withMDX = require('@next/mdx')({
  extension: /\.mdx?$/,
  options: {
    remarkPlugins: [],
    rehypePlugins: [],
  },
})

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_SENTRY_E2E_TEST_MODE: process.env.NODE_ENV !== 'production' && process.env.E2E_TEST_MODE === '1' ? '1' : '0',
  },
  serverExternalPackages: ['@resvg/resvg-js'],
  staticPageGenerationTimeout: 300,
  images: {
    loader: 'custom',
    loaderFile: './lib/media/next-image-loader.ts',
    remotePatterns: [{ protocol: 'https', hostname: 'res.cloudinary.com' }],
  },
  experimental: {
    mdxRs: true,
    cssChunking: 'strict',
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@': require('path').resolve(__dirname),
    };
    return config;
  },
}

const canUploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN)

module.exports = withSentryConfig(withMDX(nextConfig), {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  widenClientFileUpload: true,
  release: { create: canUploadSourceMaps },
  sourcemaps: { upload: canUploadSourceMaps, injectDebugIds: canUploadSourceMaps },
})
