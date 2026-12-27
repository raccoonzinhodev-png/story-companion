// Run the real plugin from Node. node tests/live/run.mjs <plugin.cjs> <vaultDir> <script.mjs> [args]
// The API key comes from SC_KEY_FILE (a plugin data.json); spending stops at SC_LIMIT dollars (ledger: SC_LEDGER).
import fs from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
const [bundle, vault, script, ...args] = process.argv.slice(2);
const mod = createRequire(import.meta.url)(path.resolve(bundle));
const M = mod.mockObsidian;
const app = new M.App(path.resolve(vault));
const key = process.env.SC_KEY_FILE ? JSON.parse(fs.readFileSync(process.env.SC_KEY_FILE, "utf8")).apiKey : "";
app.data = { apiKey: key, tutorialShown: true, ...JSON.parse(process.env.SC_SETTINGS ?? "{}") };
const plugin = new mod.default(app, { id: "story-companion" });
await plugin.onload();
const t0 = Date.now();
globalThis.onNotice = (t) => { if (/^Couldn't plan/.test(t)) globalThis.failed = true; if (process.env.SC_QUIET !== "1") console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${t.replace(/\s+/g, " ").slice(0, 260)}`); };
const run = (await import(pathToFileURL(path.resolve(script)).href)).default;
const before = M.spent();
await run({ app, plugin, M, args, story: () => [...app.vault.root.children].find((f) => f.children?.some((c) => c.name === "Story Bible")) });
console.log(`cost of all runs so far $${M.spent().toFixed(4)} (this one, about $${(M.spent() - before).toFixed(4)})`);
process.exit(0);
