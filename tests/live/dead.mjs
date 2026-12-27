// Free: every AI function against a server that only fails. Each must end with a readable message and change nothing.
import http from "node:http";
export default async ({ app, plugin, story }) => {
	let mode = ""; const real = globalThis.window.setTimeout; globalThis.window.setTimeout = (f, ms, ...a) => real(f, ms > 1000 ? ms / 200 : ms, ...a);
	const server = http.createServer((q, r) => { q.resume(); q.on("end", () => {
		const send = (s, b) => { r.writeHead(s, { "Content-Type": "application/json" }); r.end(b); }, reply = (c, f = "stop") => send(200, JSON.stringify({ choices: [{ finish_reason: f, message: { content: c } }] }));
		if (mode === "wrong key") return send(401, "{}"); if (mode === "no balance") return send(402, "{}"); if (mode === "offline") return q.socket.destroy(); if (mode === "empty") return send(200, ""); if (mode === "empty object") return reply("{}"); if (mode === "wrong shapes") return reply('{"issues":"none","notes":{"a":1},"passages":[null,3],"options":7,"ideas":[{}],"facts":[[]],"strengths":null,"chapters":"x","edits":[{"quote":5}],"summary":["a"]}'); reply("I cannot do that.");
	}); });
	await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); plugin.settings.baseUrl = `http://127.0.0.1:${server.address().port}`; plugin.settings.apiKey = "test";
	const notices = []; const old = globalThis.onNotice; globalThis.onNotice = (t) => { notices.push(t); void old; }; const crashes = []; process.on("unhandledRejection", (e) => crashes.push(String(e?.stack ?? e).split("\n").slice(0, 3).join(" ")));
	const snap = async () => JSON.stringify(await Promise.all(app.vault.getMarkdownFiles().map(async (f) => [f.path, await app.vault.read(f)])));
	const ch = app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(story().path + "/Chapters/")).sort((a, b) => a.path.localeCompare(b.path))[1]; const before = await snap(); let bad = 0;
	for (mode of ["wrong key", "no balance", "offline", "empty", "empty object", "wrong shapes", "not JSON"]) for (const id of ["review-chapter", "check-continuity", "finish-chapter", "check-notes", "build-bible", "improve-passage"]) {
		const ed = app.open(ch); notices.length = crashes.length = 0; const c = plugin.commands[id]; const text = await app.vault.read(ch); const p = text.split("\n\n").filter((x) => x.length > 150 && !/^[>#-]/.test(x))[1]; if (ed) { ed.sel = p; ed.at = text.indexOf(p); }
		plugin.panel()?.show({ kind: "loading", title: "" }); try { await (c.editorCallback ? c.editorCallback(ed) : c.callback()); } catch (e) { crashes.push(e.message); }
		const t = Date.now(); do await new Promise((r) => real(r, 60)); while ((plugin.ai.active > 0 || plugin.panel()?.result?.kind === "loading") && Date.now() - t < 6000);
		const r = plugin.panel()?.result; const said = (r?.kind === "error" ? r.message : "") || notices.join(" / ");
		const same = (await snap()) === before; const wrong = crashes.length || !same || /undefined|\[object|Cannot read|not a function|is not iterable|not JSON/.test(said) || (r?.kind === "loading" && !notices.length);
		if (wrong) { bad++; console.log(`FAIL ${mode} / ${id}: ${r?.kind} "${said.slice(0, 160)}" ${same ? "" : "NOTES CHANGED"} ${crashes[0]?.slice(0, 260) ?? ""}`); }
	}
	console.log(bad ? `${bad} of 42 failed` : "PASS 42 of 42: clear message, nothing changed"); server.close();
};
