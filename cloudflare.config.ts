import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "executable-math-reasoning-engine",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-05",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: "numeris-metadata" }),
      ARTIFACTS: bindings.r2({ name: "numeris-artifacts" }),
    },
  }),
});
