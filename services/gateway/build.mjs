import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require(
  require.resolve("esbuild", {
    paths: [".", "./node_modules", "./node_modules/tsx/node_modules", "../..", "../../node_modules/.pnpm/node_modules"],
  }),
);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const distDir = path.join(__dirname, "dist");

const WASM_OR_NATIVE_EXTERNALS = new Set(["@electric-sql/pglite", "postgres"]);

const workspacePlugin = {
  name: "hisab-workspace-resolver",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === "entry-point" || args.path.startsWith(".") || path.isAbsolute(args.path)) return;
      if (args.path.startsWith("node:")) return { path: args.path, external: true };

      if (args.path.startsWith("@hisab/")) {
        const pkg = args.path.slice("@hisab/".length);
        const dir = pkg.endsWith("-svc") ? `services/${pkg}` : `packages/${pkg}`;
        const entry = pkg.endsWith("-svc") ? "app.ts" : "index.ts";
        return { path: path.join(rootDir, dir, "src", entry) };
      }

      if (WASM_OR_NATIVE_EXTERNALS.has(args.path) && args.importer) {
        const importerReq = createRequire(pathToFileURL(args.importer));
        const resolved = importerReq.resolve(args.path);
        let rel = path.relative(distDir, resolved).replace(/\\/g, "/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return { path: rel, external: true };
      }
      return undefined;
    });
  },
};

await esbuild.build({
  entryPoints: [path.join(__dirname, "src/server.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: true,
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  outfile: path.join(distDir, "server.mjs"),
  plugins: [workspacePlugin],
});

console.log("[gateway] Bundled dist/server.mjs");
