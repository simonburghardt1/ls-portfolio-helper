import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

// Colours come from the tokens in app/globals.css (var(--chart-1), var(--positive), …), not from
// hex or rgb() literals in JS/JSX. Canvas charts resolve the vars themselves (lib/cssColor.js).
const HEX = "#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3}(?:[0-9a-fA-F]{2})?)?\\b";
const RGB = "rgba?\\(";
const COLOR_MESSAGE = "Use a colour token from app/globals.css (e.g. var(--chart-1)), not a hex or rgb() literal.";

// Only the two helpers that build rgba() strings from colours are exempt; every page and
// component is checked.
const COLOR_LITERAL_EXCEPTIONS = [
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
