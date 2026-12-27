// Bundle the real plugin against the stand-in Obsidian: node tests/live/build.mjs <out.cjs> [srcDir]
import esbuild from "esbuild";
import path from "node:path";
const [out, src = "src"] = process.argv.slice(2);
await esbuild.build({ entryPoints: [`${src}/main.ts`], bundle: true, platform: "node", format: "cjs", target: "es2022", outfile: out, loader: { ".ttf": "binary" }, logLevel: "error",
	alias: { obsidian: path.resolve("tests/live/obsidian.mjs") }, banner: { js: "var import_meta_url=require('url').pathToFileURL(__filename).href;" }, define: { "import.meta.url": "import_meta_url" },
	plugins: [{ name: "mock", setup(b) {
		b.onLoad({ filter: /main\.ts$/ }, async (a) => ({ contents: (await import("node:fs")).readFileSync(a.path, "utf8") + `\nexport * as mockObsidian from "obsidian";`, loader: "ts", resolveDir: path.dirname(a.path) }));
	} }] }).catch(() => process.exit(1));
