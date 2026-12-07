import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

// Colours come from the tokens in app/globals.css (var(--chart-1), var(--positive), …), not from
// hex or rgb() literals in JS/JSX. Canvas charts resolve the vars themselves (lib/cssColor.js).
const HEX = "#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\\b";
const RGB = "rgba?\\(";
const COLOR_MESSAGE = "Use a colour token from app/globals.css (e.g. var(--chart-1)), not a hex or rgb() literal.";

// Files written before the rule, with colour literals still in them. Take a file off this list
// when it is reworked; new files are always checked.
const COLOR_LITERAL_EXCEPTIONS = [
  "app/(app)/admin/consumer-confidence/page.jsx",
  "app/(app)/admin/data-import/page.jsx",
  "app/(app)/admin/high-beta-momentum/page.jsx",
  "app/(app)/admin/ism/page.jsx",
  "app/(app)/admin/ism-services/page.jsx",
  "app/(auth)/**",
  "app/(app)/macro/leading/_ism/IsmDashboard.jsx",
  "app/(app)/portfolio/markets/seasonality/page.jsx",
  "app/(app)/portfolio/track-record/EquityCurveTab.jsx",
  "app/(app)/portfolio/backtesting/page.jsx",
  "app/components/LineChart.jsx",
  "app/components/RegimeChart.jsx",
  "app/components/SignBars.jsx",
  // Turn colours into rgba() strings by design
  "app/lib/cssColor.js",
  "app/lib/heat.js",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  {
    files: ["app/**/*.{js,jsx}"],
    ignores: COLOR_LITERAL_EXCEPTIONS,
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=/${HEX}|${RGB}/]`, message: COLOR_MESSAGE },
        { selector: `TemplateElement[value.raw=/${HEX}|${RGB}/]`, message: COLOR_MESSAGE },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
