import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Browser security headers, sent with every page.
 *
 * - The first policy is ENFORCED. It stops the app being shown inside another site's frame (clickjacking), stops
 *   injected <base> tags and plug-ins, and upgrades any stray http:// request to https://.
 * - The second, stricter policy is sent as REPORT-ONLY: the browser lists anything it would have blocked in its
 *   console without breaking the page. Run the app through bank connection and QuickBooks sign-in with the console
 *   open; once nothing is reported, change the header name to Content-Security-Policy to enforce it.
 */
const enforcedCsp = ["frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'", ...(isProduction ? ["upgrade-insecure-requests"] : [])].join("; ");

const reportOnlyCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.plaid.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.plaid.com",
  "frame-src https://cdn.plaid.com https://*.plaid.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://appcenter.intuit.com https://*.intuit.com",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  // Tell browsers to use HTTPS only, for two years, including subdomains.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Content-Security-Policy", value: enforcedCsp },
  { key: "Content-Security-Policy-Report-Only", value: reportOnlyCsp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Don't advertise the framework in a response header.
  poweredByHeader: false,
  // Never ship readable source code to browsers.
  productionBrowserSourceMaps: false,
  experimental: {
    serverActions: {
      bodySizeLimit: "5mb",
    },
  },
  images: {
    remotePatterns: [
      // Supabase Storage public URLs, if used for logos/avatars
      { protocol: "https", hostname: "*.supabase.co" },
    ],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
