import type { NextConfig } from "next";

// buddy-mode has no marketing landing page: "/" always opens the login screen,
// on every domain.
const nextConfig: NextConfig = {
  async redirects() {
    return [
      {
        source: "/",
        destination: "/login",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
