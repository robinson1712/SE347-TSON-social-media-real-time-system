import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  async rewrites() {
    const upstream = new URL(process.env.GATEWAY_UPSTREAM || "http://127.0.0.1:8080");
    if (!["http:", "https:"].includes(upstream.protocol) || upstream.username || upstream.password || upstream.pathname !== "/" || upstream.search || upstream.hash) {
      throw new Error("GATEWAY_UPSTREAM must be an HTTP(S) origin without credentials or path");
    }
    return [
      { source: "/api/:path*", destination: `${upstream.origin}/api/:path*` },
      { source: "/ws/:path*", destination: `${upstream.origin}/ws/:path*` },
      { source: "/ws-notifications/:path*", destination: `${upstream.origin}/ws-notifications/:path*` },
    ];
  },
  async redirects() {
    // Stories, group discussions (Explore/Topic), group outings and the
    // "for you" page with its taste profile were removed;
    // keep old links working. A legacy discussion is a group post, which
    // post detail still serves to its author.
    return [
      { source: "/forums/:path*", destination: "/", permanent: false },
      { source: "/explore/:path*", destination: "/", permanent: false },
      { source: "/stories", destination: "/", permanent: false },
      { source: "/outings", destination: "/", permanent: false },
      { source: "/outings/:path*", destination: "/", permanent: false },
      { source: "/for-you", destination: "/", permanent: false },
      { source: "/for-you/:path*", destination: "/", permanent: false },
      { source: "/taste", destination: "/", permanent: false },
      { source: "/taste/:path*", destination: "/", permanent: false },
      { source: "/topic/:id", destination: "/post/:id", permanent: false },
      { source: "/topic", destination: "/", permanent: false },
      { source: "/saved", destination: "/profile?tab=saved", permanent: false },
    ];
  },
};
export default config;
