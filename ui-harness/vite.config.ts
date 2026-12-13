import { defineConfig } from "vite";
import { resolve } from "node:path";

const ui = resolve(__dirname, "..");
const mock = (f: string) => resolve(__dirname, "mocks", f);

// Stand-ins for the app shell and the data hooks; every component under test is the real one.
const relativeMocks: Record<string, string> = {
  "../hooks": mock("hooks.ts"),
  "../hooks/use-loops": mock("use-loops.ts"),
};

export default defineConfig({
  root: __dirname,
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: [
      { find: "@/components/layout/layout-context", replacement: mock("layout-context.ts") },
      { find: "@/features/ai-assistant/components/ai-assistant-panel", replacement: mock("ai-panel.tsx") },
      { find: "@/features/ai-assistant/hooks/use-demo-agent-access", replacement: mock("demo-access.ts") },
      { find: "@/features/loops/hooks/use-loops", replacement: mock("use-loops.ts") },
      { find: "next/link", replacement: mock("next-link.tsx") },
      { find: /^@\//, replacement: `${ui}/src/` },
    ],
  },
  plugins: [
    {
      name: "relative-mocks",
      enforce: "pre",
      resolveId(id, importer) {
        if (importer && importer.includes("/src/") && relativeMocks[id]) return relativeMocks[id];
        return null;
      },
    },
  ],
  define: { "process.env": "{}" },
  server: { port: 5199, strictPort: true, fs: { allow: [resolve(ui, "..")] } },
});
