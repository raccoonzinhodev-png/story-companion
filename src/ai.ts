import { requestUrl } from "obsidian";
import { isLocalAddress } from "./context";
import { arr, obj, parseJsonLoose, str } from "./text";

export interface AiSettings {
	apiKey: string;
	baseUrl: string;
	model: string;
	timeoutMin?: number;        // minutes to wait for a long answer (a local AI can be slow)
}

export const NO_KEY = "Add your AI key in Settings → Story Companion first (an AI on your own computer needs only its address).";

class BadReply extends Error {}
/** A hiccup that is worth trying again: no connection, a timeout, too many requests, a server error. */
class Transient extends Error {}

export interface Usage { requests: number; promptTokens: number; completionTokens: number; cacheHitTokens?: number; }

/** A small OpenAI-compatible chat client (DeepSeek by default). Uses Obsidian's requestUrl so it works on mobile too. */
export class AiClient {
	/** The last raw reply, for troubleshooting (not saved anywhere). */
	lastReply = "";
	constructor(private settings: () => AiSettings, private onUsage: (u: Usage) => void) {}

	/** The service in the settings doesn't know JSON mode: remembered, so it isn't tried on every request. */
	private plainFor = "";

	get ready(): boolean { const s = this.settings(); return !!s.apiKey.trim() || isLocalAddress(s.baseUrl); }

	/** One tiny request, to see if the connection in the settings works. Returns the seconds it took. */
	async test(): Promise<number> {
		const start = Date.now();
		await this.once("Reply with JSON only.", 'Reply with exactly this JSON: {"ok": true}', { maxTokens: 400, temperature: 0 });
		return (Date.now() - start) / 1000;
	}

	/** Ask for a JSON reply. A reply that can't be read (it happens now and then) is retried up to twice. */
	async json<T = unknown>(system: string, user: string, opts: { maxTokens?: number; temperature?: number; patient?: boolean } = {}): Promise<T> {
		// patient = a long job (a chapter): wait out a bad connection or a busy server instead of giving up
		for (let attempt = 1; ; attempt++) {
			try {
				return await this.once<T>(system, user, opts);
			} catch (e) {
				const retry = e instanceof BadReply ? attempt < 3 : e instanceof Transient && attempt < (opts.patient ? 6 : 2);       // a quick request gets one more try
				if (!retry) throw e;
				console.warn(`Story Companion: ${(e as Error).message} (attempt ${attempt}), retrying`);
				if (e instanceof Transient) await new Promise((r) => window.setTimeout(r, opts.patient ? 5000 * attempt * attempt : 2000));
			}
		}
	}

	private async once<T>(system: string, user: string, opts: { maxTokens?: number; temperature?: number; patient?: boolean }): Promise<T> {
		const s = this.settings();
		if (!this.ready) throw new Error(NO_KEY);
		const local = isLocalAddress(s.baseUrl), deepseek = /deepseek\.com/i.test(s.baseUrl);
		const who = deepseek ? "DeepSeek" : local ? "The AI on your computer" : "The AI service";
		const url = s.baseUrl.replace(/\/+$/, "") + "/chat/completions";
		const body: Record<string, unknown> = {
			model: s.model,
			messages: [{ role: "system", content: system }, { role: "user", content: user }],
			max_tokens: opts.maxTokens ?? 4000,
			temperature: opts.temperature ?? 0.3,
		};
		if (this.plainFor !== url) body.response_format = { type: "json_object" };
		if (deepseek && /deepseek-v4/i.test(s.model)) body.thinking = { type: "disabled" };

		let res;
		let timer = 0;
		try {
			res = await Promise.race([
				requestUrl({
					url, method: "POST", throw: false,
					contentType: "application/json",
					headers: s.apiKey.trim() ? { Authorization: `Bearer ${s.apiKey.trim()}` } : {},
					body: JSON.stringify(body),
				}),
				new Promise<never>((_, rej) => { timer = window.setTimeout(() => rej(new Error("timeout")), Math.max(opts.patient ? 360000 : 120000, local ? (s.timeoutMin ?? 0) * 60000 : 0)); }),
			]);
		} catch (e) {
			throw new Transient((e as Error).message === "timeout" ? `${who} took too long to answer. ${local ? "Raise the waiting time in the settings, or use a smaller model." : "Please try again."}` : local ? "Couldn't reach the AI on your computer. Is it running, and is the address in the settings right?" : `Couldn't reach ${deepseek ? "DeepSeek" : "the AI service"}. Check your internet connection.`);
		} finally { window.clearTimeout(timer); }
		if (res.status === 429 || res.status >= 500) throw new Transient(res.status === 429 ? "Too many requests right now. Wait a moment and try again." : `${who} is busy (error ${res.status}). Please try again.`);
		if (res.status !== 200) {
			const msg: Record<number, string> = {
				401: "The API key was rejected. Check it in Settings → Story Companion.",
				402: deepseek ? "Your DeepSeek account is out of balance. Top it up at platform.deepseek.com." : "Your AI account is out of balance.",
				404: `${who} doesn't know the model "${s.model}", or the API address is wrong. Check both in Settings → Story Companion.`,
				429: "Too many requests right now. Wait a moment and try again.",
			};
			let detail = "";
			try { const err = obj(res.json as unknown).error; detail = str(obj(err).message) || str(err); } catch { /* not JSON */ }
			if (res.status === 400 && body.response_format && /response_format|json/i.test(detail)) {          // some local servers have no JSON mode: ask again without it
				this.plainFor = url;
				return this.once<T>(system, user, opts);
			}
			throw new Error(msg[res.status] ?? `${who} returned an error (${res.status}). ${detail}`.trim());
		}
		const data = obj(res.json as unknown);
		const u = obj(data.usage);
		if (data.usage) this.onUsage({ requests: 1, promptTokens: Number(u.prompt_tokens) || 0, completionTokens: Number(u.completion_tokens) || 0, cacheHitTokens: Number(u.prompt_cache_hit_tokens) || 0 });
		const choice = obj(arr(data.choices)[0]);
		const content = str(obj(choice.message).content);
		this.lastReply = content;
		if (choice.finish_reason === "length")
			throw new Error("The reply was too long and got cut off. Try a shorter passage or chapter.");
		try {
			return parseJsonLoose(content) as T;
		} catch {
			throw new BadReply("The AI's reply wasn't in the expected format. Please try again.");
		}
	}
}
