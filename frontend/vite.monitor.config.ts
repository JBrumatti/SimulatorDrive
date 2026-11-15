import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist-monitor",
    lib: {
      entry: "src/monitor/previewPeer.ts",
      formats: ["es"],
      fileName: () => "preview-peer.js",
    },
  },
});
