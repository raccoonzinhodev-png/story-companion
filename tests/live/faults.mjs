// Free: write a whole book against a stand-in AI server that fails in every way a real one does.
// node tests/live/run.mjs <plugin.cjs> <copy of a vault with written chapters> tests/live/faults.mjs <recorded calls.jsonl> [seed]
import http from "node:http"; import fs from "node:fs";
export default async ({ app, plugin, args, story }) => {
	const calls = fs.readFileSync(args[0], "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((c) => c.reply?.content);
	const kind = (req) => { const u = req.messages[1].content, i = u.lastIndexOf("==========\n\n"); return (i < 0 ? req.messages[0].content : u.slice(i + 12)).slice(0, 45); };
	let seed = Number(args[1] ?? 1); const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	let n = 0, broke = Infinity; const faults = {}; const half = new Set(), used = new Map();
	const server = http.createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
		n++; const req = JSON.parse(b), k = kind(req), list = calls.filter((c) => kind(c.req) === k), at = used.get(k) ?? 0; used.set(k, at + 1);
		const good = list.length ? list[at % list.length].reply.content : "{}";
		const send = (status, body) => { r.writeHead(status, { "Content-Type": "application/json" }); r.end(typeof body === "string" ? body : JSON.stringify(body)); };
		const reply = (content, finish_reason = "stop") => send(200, { model: "x", choices: [{ finish_reason, message: { content } }] });
		if (n >= broke) return send(402, { error: { message: "Insufficient Balance" } });
		if (rnd() > 0.3) return reply(good);
		const f = ["drop", "429", "503", "empty body", "login page", "broken JSON", "cut off", "stopped halfway"][Math.floor(rnd() * 8)]; faults[f] = (faults[f] ?? 0) + 1;
		const part = good.slice(0, Math.floor(good.length / 2));
		if (f === "drop") return q.socket.destroy();
		if (f === "429" || f === "503") return send(+f, { error: { message: "busy" } });
		if (f === "empty body") return send(200, "");
		if (f === "login page") return send(200, "<html><body>Please sign in to the Wi-Fi</body></html>");
		if (f === "broken JSON") return reply(/^\s*\{/.test(good) ? part : good);
		if (/^TASK: write/i.test(k)) half.add(part.trim().slice(-60));
		return reply(part, f === "cut off" ? "length" : "insufficient_system_resource");
	}); });
	await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
	plugin.settings.baseUrl = `http://127.0.0.1:${server.address().port}`; plugin.settings.apiKey = "test";
	const real = globalThis.window.setTimeout; globalThis.window.setTimeout = (f, ms, ...a) => real(f, ms > 1000 ? ms / 100 : ms, ...a);
	const root = story(), files = app.vault.getMarkdownFiles().filter((f) => /\/Chapters\/\d/.test(f.path) && !/Backups/.test(f.path)).sort((a, b) => a.path.localeCompare(b.path));
	for (const f of files) await app.vault.process(f, (t) => { const i = t.indexOf("> [!note]"); return i < 0 ? t : t.slice(0, i); });
	const words = async () => Promise.all(files.map(async (f) => { const t = await app.vault.read(f), i = t.indexOf("> [!note]"); return i < 0 ? 0 : t.slice(i).split(/\s+/).length; }));
	const idle = async () => { do await new Promise((r) => setTimeout(r, 200)); while (plugin.writing || plugin.ai.active > 0); };
	broke = 14; await plugin.writeRemaining(root); await idle(); const first = await words();
	console.log(first.some((w) => !w) ? "PASS" : "FAIL", "out of balance: stops, keeps what is written |", first.join(" "));
	broke = Infinity; let runs = 0; while ((await words()).some((w) => !w) && runs++ < 6) { await plugin.writeRemaining(root); await idle(); }
	const last = await words(); console.log(last.every((w) => w > 200) ? "PASS" : "FAIL", `continues and finishes (${runs} more run${runs === 1 ? "" : "s"}) |`, last.join(" "));
	const texts = await Promise.all(files.map((f) => app.vault.read(f)));
	console.log(texts.some((t) => [...half].some((h) => t.trimEnd().endsWith(h))) ? "FAIL" : "PASS", `no half chapter was saved (${half.size} half chapters sent)`);
	console.log(texts.every((t) => (t.match(/> \[!note\]/g) ?? []).length === 1) ? "PASS" : "FAIL", "every chapter written exactly once |", `${n} requests, faults: ${JSON.stringify(faults)}`);
	server.close();
};
