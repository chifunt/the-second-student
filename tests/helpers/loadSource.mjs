import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../..", import.meta.url));

// Load TypeScript source modules through Vite so tests read exactly what the
// app ships, without a separate TS toolchain.
export async function loadSourceModules(paths) {
  const server = await createServer({
    root,
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null },
  });

  try {
    const modules = {};

    for (const path of paths) {
      modules[path] = await server.ssrLoadModule(path);
    }

    return modules;
  } finally {
    await server.close();
  }
}
