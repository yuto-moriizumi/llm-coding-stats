import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: ".",
  },
  async redirects() {
    return [{ source: "/", destination: "/agent/code", permanent: false }];
  },
};

export default nextConfig;
