import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
export default defineConfig([
  { ignores: ["src/components/stageshow/kit/**"] },
  ...nextVitals,
  ...nextTs,
  { rules: { "@next/next/no-img-element": "off" } },
]);
