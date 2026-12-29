// The backend for pi-web's real server, through the same contract as the mock (contract.js). Chat uses the endpoints
// pi-web has today: sessions, their event stream, commands, answers to approval requests, and the model list. The
// services the shared server doesn't have yet (the Google front door, the team service, workspaces, files, people's
// own accounts, routines) report their capability as off, so the UI hides those features instead of faking them.
// Not yet run against a live pi-web: written to its types (src/types.ts, src/extension-ui.ts, src/server.ts).
import { checkBackend, CAPABILITIES, NO_TEAM } from "./contract.js";
import { personFrom, orgFrom } from "./identity.js";

const BRAND_KEY = "pi-simple.brand";
const TIMEOUT_MS = 15000;

const TOOLS_KEY = "pi-simple.tools";
const readLocal = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
const readBrand = () => readLocal(BRAND_KEY);
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((c) => c.type === "text").map((c) => c.text).join(""));

/** pi's saved messages (AgentMessage[]) as the events a live run would have sent, so old chats draw like new ones. */
export function eventsFromMessages(messages) {
	const out = [];
	const agent = (event) => out.push({ type: "agent_event", event });
	let open = false;
	const end = () => { if (open) agent({ type: "agent_end", messages: [] }); open = false; };
	for (const m of messages) {
		if (m.role === "user") {
			end();
			agent({ type: "message_start", message: { role: "user", content: textOf(m.content) } });
			continue;
		}
		if (!open) { agent({ type: "agent_start" }); open = true; }
		if (m.role === "assistant") {
			const text = textOf(m.content);
			if (text) {
				agent({ type: "message_start", message: { role: "assistant", model: m.model } });
				agent({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } });
				agent({ type: "message_end", message: { role: "assistant", stopReason: m.stopReason, model: m.model } });
			}
			for (const c of m.content ?? []) if (c.type === "toolCall") agent({ type: "tool_execution_start", toolCallId: c.id, toolName: c.name, args: c.arguments ?? {} });
		} else if (m.role === "toolResult") {
			agent({ type: "tool_execution_end", toolCallId: m.toolCallId, toolName: m.toolName, result: { details: m.details ?? null }, isError: !!m.isError });
		}
	}
	end();
	return out;
}

export function createPiWebBackend({ base = "" } = {}) {
	async function call(path, { method = "GET", body } = {}) {
		const res = await fetch(base + path, {
			method, credentials: "include", signal: AbortSignal.timeout(TIMEOUT_MS),
			headers: body === undefined ? undefined : { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status} ${await res.text().catch(() => "")}`.trim());
		return res.json();
	}
	const optional = (path) => call(path).catch(() => null);
	const models = new Map();
	const capabilities = Object.fromEntries(Object.keys(CAPABILITIES).map((k) => [k, false]));

	return checkBackend({
		kind: "piweb",
		capabilities,
		auth: {
			mode: "none",
			me: async () => personFrom(await optional("/api/me")),
			signIn: async () => null,
			signOut: async () => {},
		},
		org: async (me) => orgFrom(readBrand(), me?.email),
		async models() {
			const { models: list } = await call("/api/models");
			for (const m of list) models.set(m.id, m);
			return {
				models: list.map((m) => {
					const name = m.name ?? m.id;
					const version = name.match(/\d+(\.\d+)*/)?.[0] ?? "";
					return { id: m.id, provider: m.provider, name, family: name.replace(/^Claude\s+/i, "").replace(version, "").trim() || name, version };
				}),
				defaultId: null,
			};
		},
		/** The tool table: the server's (proposed GET /api/tools), else a local one, else none (the UI then names tools from what pi calls). */
		tools: async () => (await optional("/api/tools"))?.tools ?? readLocal(TOOLS_KEY) ?? {},
		agents: async () => ({ agents: [], starters: [] }),
		glossary: async () => [],
		sessions: {
			async list() {
				const { sessions } = await call("/api/sessions?limit=100");
				return sessions.map((s) => ({ id: s.id, title: s.name || s.firstMessage || "New chat", created: Date.parse(s.created), updated: Date.parse(s.modified), running: !!s.isRunning }));
			},
			async create() {
				const { sessionId } = await call("/api/sessions", { method: "POST", body: {} });
				return { id: sessionId };
			},
			async history(id) {
				const state = await call(`/api/sessions/${encodeURIComponent(id)}/state`);
				return eventsFromMessages(state.messages ?? []);
			},
			subscribe(id, onEvent) {
				const source = new EventSource(`${base}/api/sessions/${encodeURIComponent(id)}/events`, { withCredentials: true });
				source.onmessage = (m) => {
					try { onEvent(JSON.parse(m.data)); } catch (e) { console.error(`pi-web event for ${id} not understood:`, e); }
				};
				return () => source.close();
			},
			async command(id, cmd) {
				const path = `/api/sessions/${encodeURIComponent(id)}/command`;
				if (cmd.type === "set_model") {
					const m = models.get(cmd.modelId);
					if (!m) throw new Error(`Unknown model ${cmd.modelId}`);
					return call(path, { method: "POST", body: { type: "set_model", provider: m.provider, modelId: m.id } });
				}
				if (cmd.type === "prompt") return call(path, { method: "POST", body: { type: "prompt", text: cmd.text } });
				return call(path, { method: "POST", body: cmd });
			},
			async respond(id, answer) {
				await call(`/api/sessions/${encodeURIComponent(id)}/ui-response`, { method: "POST", body: answer });
			},
		},
		connections: {
			list: async () => [],
			connect: async () => { throw new Error("pi-web has no connections service yet"); },
			disconnect: async () => { throw new Error("pi-web has no connections service yet"); },
			act: async () => ({ ok: false }),
		},
		workspace: {
			get: async () => ({ status: "ready", usedMb: null, quotaGb: null, keepDays: null, restorePoints: [] }),
			restart: async () => { throw new Error("pi-web has no workspace service yet"); },
			restore: async () => { throw new Error("pi-web has no workspace service yet"); },
		},
		routines: { list: async () => [] },
		verify: async () => { throw new Error("pi-web has no double-check service yet"); },
		team: () => NO_TEAM,
		notifications: async () => [],
		on: () => () => {},
		demo: null,
	});
}
