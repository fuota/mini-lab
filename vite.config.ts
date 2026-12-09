import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { generationApi } from "./server/plugin";

export default defineConfig({
  plugins: [react(), generationApi()],
  // Generation writes the primitive library, the module cache and logs while the dev server runs. The browser gets
  // new primitives in the API response, so none of these may trigger a page reload (it would lose the generated problem).
  server: { watch: { ignored: ["**/src/primitives/library/**", "**/src/modules/cache/**", "**/logs/**", "**/scripts/out/**"] } },
  // The validator tests run whole param grids through a sandbox (the escape measurement runs ~23 corrupted
  // modules); the 5 s default flaked under CPU load. Failures should be about the code, not the clock.
  test: { testTimeout: 120_000, hookTimeout: 120_000 },
});
