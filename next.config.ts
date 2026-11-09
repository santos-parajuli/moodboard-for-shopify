import type { NextConfig } from "next";

const SHOPIFY_STOREFRONT_ORIGIN =
  process.env.NEXT_PUBLIC_SHOPIFY_STOREFRONT_ORIGIN ||
  "https://tli-cad-dev2026.myshopify.com";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "192.168.1.203",
    "192.168.1.201",
    "192.168.1.102",
    "192.168.1.163",
    "192.168.1.164",
  ],

  // Proxy Shopify App Proxy paths through this Next.js origin so the
  // browser makes same-origin requests (no CORS issues). /apps/wlsp/*
  // is forwarded to the real Shopify storefront where the Wishlist
  // Suite app proxy actually lives.
  async rewrites() {
    return [
      {
        source: "/apps/wlsp/:path*",
        destination: `${SHOPIFY_STOREFRONT_ORIGIN}/apps/wlsp/:path*`,
      },
    ];
  },
};

export default nextConfig;
