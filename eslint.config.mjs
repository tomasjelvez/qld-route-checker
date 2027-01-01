import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// src/domain/ holds pure rules: no network, no database, no React, no other layer.
const domainBoundary = {
  files: ["src/domain/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            regex: "^(\\.\\./)+(app|components|routing|matching|ingest|db|api)(/|$)",
            message: "src/domain/ must not import from other layers.",
          },
          {
            regex: "^@/(?!domain/)",
            message: "src/domain/ must not import from other layers.",
          },
          {
            regex: "^(react|react-dom|next|pg)(/|$)",
            message: "src/domain/ must stay free of React, Next.js and database code.",
          },
          {
            regex: "^node:(http|https|net|dgram|dns|fs|child_process)(/|$)",
            message: "src/domain/ must not do I/O.",
          },
        ],
      },
    ],
  },
};

// The check must not depend on where a route came from: adding a routing provider never touches matching/.
const matchingBoundary = {
  files: ["src/matching/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            regex: "^(\\.\\./)+(routing|api|app|components)(/|$)",
            message: "src/matching/ must not depend on routing providers, the API or the UI.",
          },
          {
            regex: "^@/(routing|api|app|components)(/|$)",
            message: "src/matching/ must not depend on routing providers, the API or the UI.",
          },
        ],
      },
    ],
  },
};

const config = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "scripts/phase0/**",
      "data/**",
      "playwright-report/**",
      "test-results/**",
      "next-env.d.ts",
    ],
  },
  ...nextVitals,
  ...nextTs,
  domainBoundary,
  matchingBoundary,
];

export default config;
