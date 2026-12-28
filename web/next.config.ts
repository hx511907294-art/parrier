import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

// The Go binary embeds the static export and serves the API. In development the
// API is a `parrier web` running on its default port, or PARRIER_WEB_API.
const config: NextConfig = dev
  ? { rewrites: async () => [{ source: "/api/:path*", destination: `${process.env.PARRIER_WEB_API ?? "http://127.0.0.1:8787"}/api/:path*` }] }
  : { output: "export", images: { unoptimized: true } };

export default config;
