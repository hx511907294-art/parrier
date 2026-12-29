import { createMDX } from 'fumadocs-mdx/next';

/** @type {import('next').NextConfig} */
const config = {
  turbopack: { root: import.meta.dirname },
  // Static files in out/, served by Vercel with the rewrites in vercel.json.
  output: 'export',
  // Every published link ends in a slash, as the Astro site's did.
  trailingSlash: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  experimental: { globalNotFound: true },
};

export default createMDX()(config);
