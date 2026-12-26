import type { NextConfig } from "next";

const SERVER_URL = process.env.PROOFPLAY_SERVER_URL || "http://127.0.0.1:9090";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      {
        source: "/api/engine/:path*",
        destination: `${SERVER_URL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
