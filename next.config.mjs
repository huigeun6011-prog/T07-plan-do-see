// next dev would otherwise append its own instructions to AGENTS.md; this repo keeps AGENTS.md as the single source of truth.
// The dev badge at the bottom-left is hidden on purpose.
// Pages and API routes read these files at runtime. Ship them with the serverless functions.
export default {
  agentRules: false,
  async headers() {
    // Every page and API response tells crawlers not to index it.
    return [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
  devIndicators: false,
  outputFileTracingIncludes: {
    "/": ["./data/boss-catalog.csv", "./public/maple/boss-icons/index.csv", "./data/doping-items.csv", "./data/job-aliases.csv"],
    "/register": ["./data/boss-catalog.csv"],
    "/retro": ["./public/maple/boss-icons/index.csv"],
    "/api/day": ["./data/doping-items.csv"],
    "/api/week": ["./data/boss-catalog.csv", "./public/maple/boss-icons/index.csv"],
    "/api/retro/*": ["./data/job-aliases.csv"],
  },
};
