import type { NextConfig } from "next";

const shopDomain = process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN || "tli-cad-dev2026.myshopify.com";
// Strip any protocol the user might have accidentally included
const cleanDomain = shopDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
const storefrontOrigin = `https://${cleanDomain}`;

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "192.168.1.203",
    "192.168.1.201",
    "192.168.1.102",
    "192.168.1.163",
    "192.168.1.164",
  ],

  async rewrites() {
    return [
      {
        source: "/apps/wlsp/:path*",
        destination: `${storefrontOrigin}/apps/wlsp/:path*`,
      },
    ];
  },
};

export default nextConfig;
