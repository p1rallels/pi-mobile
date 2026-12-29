// The mock backend: everything the UI needs, from sample data (fixtures.js) and scripted answers, through the same
// contract a real backend meets (contract.js). Chat runs come out as pi-web's own events (agent_event, state_patch,
// extension_ui_request), so the UI that draws them works unchanged against pi-web's server.
//
// Browser storage it keeps (demo only): "pi-simple.me" who signed in, "pi-simple.brand" the company's name and logo,
// "pi-simple.mockCaps" capabilities to switch off (e.g. {"team": false}) to see the UI without that service,
// "pi-simple.tools" names and colors for tools ({ id: { name, short, color, match? } }), merged over the sample ones.
import { CAPABILITIES, checkBackend } from "./contract.js";
import { personFrom, orgFrom } from "./identity.js";
import { CONNECTIONS, TOOL_META, AGENTS, HOME_CARDS, GLOSSARY, MODELS, DEFAULT_MODEL, TEAM, ROUTINES, SEED, pickScenario, findClient } from "./fixtures.js";
import { createTeam } from "./mock-team.js";

const ME_KEY = "pi-simple.me";
const BRAND_KEY = "pi-simple.brand";
const CAPS_KEY = "pi-simple.mockCaps";
const TOOLS_KEY = "pi-simple.tools";
const ABORT = Symbol("abort");

const store = {
	get: (k) => { try { return JSON.parse(localStorage.getItem(k) ?? "null"); } catch { return null; } },
	set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
	del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const today = (h, m = 0) => new Date().setHours(h, m, 0, 0);

export function createMockBackend() {
	const off = store.get(CAPS_KEY) ?? {};
	const capabilities = Object.fromEntries(Object.keys(CAPABILITIES).map((k) => [k, off[k] !== false]));
	const topics = new Map();
	const on = (topic, fn) => {
		topics.set(topic, [...(topics.get(topic) ?? []), fn]);
		return () => topics.set(topic, (topics.get(topic) ?? []).filter((f) => f !== fn));
	};
	const announce = (topic) => (topics.get(topic) ?? []).forEach((fn) => fn());
	const conns = CONNECTIONS.map((c) => ({ ...c }));
	const conn = (id) => conns.find((c) => c.id === id);
	const ws = { status: "ready", usedMb: 120, quotaGb: 5, keepDays: 30, restorePoints: [{ id: "morning", label: "This morning, 6:00" }, { id: "yesterday", label: "Yesterday, 6:00" }, { id: "twodays", label: "2 days ago, 6:00" }] };
	const demo = { busy: false, firstRisk: true };
	const sessions = new Map();
	let uid = 0;
	const nextId = (p) => `${p}${++uid}`;
	const modelOf = (id) => MODELS.find((m) => m.id === id) ?? MODELS.find((m) => m.id === DEFAULT_MODEL);

	function newSession(created = Date.now()) {
		const s = { id: nextId("s"), title: "New chat", created, updated: created, log: [], listeners: new Set(), run: null, queue: [], model: DEFAULT_MODEL, approvals: new Map(),
			ctx: { pending: null, pendingBefore: null, pdf: null, lastClient: null } };
		sessions.set(s.id, s);
		return s;
	}
	const session = (id) => {
		const s = sessions.get(id);
		if (!s) throw new Error(`Unknown session ${id}`);
		return s;
	};
	function emit(s, ev) {
		s.log.push(ev);
		s.updated = ev.at;
		for (const fn of s.listeners) fn(ev);
	}

	// ---------- one run: a scripted answer, played out as pi-web events ----------
	function sleep(r, ms) {
		if (r.instant) return Promise.resolve();
		return new Promise((res, rej) => {
			const t = setTimeout(() => { r.cancel = null; res(); }, ms);
			r.cancel = () => { clearTimeout(t); rej(ABORT); };
		});
	}
	function answerOf(r, requestId) {
		return new Promise((res, rej) => {
			r.answers.set(requestId, (v) => { r.cancel = null; r.answers.delete(requestId); res(v); });
			r.cancel = () => rej(ABORT);
		});
	}

	async function run(s, prompt, { instant = false, at = null } = {}) {
		const r = { aborted: false, cancel: null, instant, answers: new Map() };
		const stamp = () => (instant ? at : Date.now());
		const send = (ev) => emit(s, { ...ev, at: stamp() });
		const agent = (event) => send({ type: "agent_event", event });
		const model = modelOf(s.model);
		const attachments = prompt.attachments ?? [];
		if (prompt.x_retry) s.ctx.pending = s.ctx.pendingBefore;
		s.ctx.pendingBefore = s.ctx.pending;
		s.ctx.lastClient = findClient(prompt.text) ?? s.ctx.lastClient;
		s.ctx.pdf = attachments.find((a) => /\.pdf$/i.test(a.name)) ?? s.ctx.pdf;
		const sc = pickScenario({
			text: prompt.text, attachments, agent: prompt.agent ?? null, pending: s.ctx.pending, chatPdf: s.ctx.pdf, lastClient: s.ctx.lastClient,
			thorough: !instant && !!model.thorough, firstRisk: !instant && demo.firstRisk, undoBlock: prompt.undoOf ? { requestId: prompt.undoOf } : null,
		});
		if (!instant && sc.id === "balance" && sc.plan) demo.firstRisk = false;
		s.ctx.pending = sc.pending ?? null;
		if (sc.pdf) s.ctx.pdf = sc.pdf;
		s.run = r;
		agent({ type: "message_start", message: { role: "user", content: prompt.text, x_attachments: attachments, x_agent: prompt.agent ?? null } });
		agent({ type: "agent_start" });
		if (s.title === "New chat" && sc.title !== "New chat") {
			s.title = sc.title;
			send({ type: "state_patch", patch: { sessionName: sc.title } });
		}
		if (sc.plan) send({ type: "x_plan", steps: sc.plan });
		try {
			if (demo.busy && !instant) {
				demo.busy = false;
				send({ type: "x_waiting", on: true });
				await sleep(r, 2600);
				send({ type: "x_waiting", on: false });
			}
			await play(s, r, sc.events, model, send, agent);
		} catch (e) {
			if (e !== ABORT) throw e;
			agent({ type: "message_end", message: { role: "assistant", stopReason: "aborted" } });
		}
		agent({ type: "agent_end", messages: [] });
		s.run = null;
		if (s.queue.length) run(s, s.queue.shift());
	}

	async function play(s, r, events, model, send, agent) {
		for (const ev of events) {
			if (r.aborted) throw ABORT;
			const { t, ...rest } = ev;
			switch (t) {
				case "progress": send({ type: "x_progress", index: ev.i }); break;
				case "step": await step(r, ev, model, agent); break;
				case "text": await text(r, ev.md, model, agent); break;
				case "file": send({ type: "x_block", block: { kind: "file", name: ev.name, size: ev.size, url: URL.createObjectURL(ev.make()) } }); break;
				case "undone": send({ type: "x_change_undone", requestId: ev.block?.requestId ?? null }); break;
				case "approval": {
					const id = nextId("ui");
					send({ type: "extension_ui_request", request: { id, method: "confirm", title: ev.title, message: ev.desc,
						details: { kind: "changes", doc: ev.doc, cols: ev.cols, rows: ev.rows, num: ev.num ?? null, undo: ev.undo ?? null } } });
					const answer = r.instant ? { id, confirmed: true } : await answerOf(r, id);
					send({ type: "extension_ui_closed", id });
					s.approvals.set(id, { undo: ev.undo ?? null });
					if ((await play(s, r, answer.confirmed ? ev.approve : ev.cancel, model, send, agent)) === "halt") return "halt";
					if (answer.confirmed) send({ type: "x_change_applied", requestId: id });
					break;
				}
				case "connect": {
					const c = conn(ev.tool);
					if (r.instant || c.status === "connected") break;
					const id = nextId("ui");
					send({ type: "extension_ui_request", request: { id, method: "select", title: `Connect ${c.name}`, options: [`Sign in with ${c.provider}`, "Not now"],
						details: { kind: "connect", connection: c.id, why: ev.why } } });
					const answer = await answerOf(r, id);
					send({ type: "extension_ui_closed", id });
					if (!String(answer.value ?? "").startsWith("Sign in")) {
						await text({ ...r, instant: true }, `OK, I'll stop here. You can connect ${c.name} any time from **Connections** in the menu.`, model, agent);
						return "halt";
					}
					c.status = "connected";
					c.checked = "just now";
					announce("connections");
					await sleep(r, 500);
					break;
				}
				default: send({ type: "x_block", block: { kind: t, ...rest } });
			}
		}
	}

	async function step(r, ev, model, agent) {
		const toolCallId = nextId("call");
		const toolName = ev.raw ?? ev.tool ?? "work";
		const t0 = performance.now();
		agent({ type: "tool_execution_start", toolCallId, toolName, args: {}, x_label: { tool: ev.tool ?? null, running: ev.run, detail: ev.detail ?? null, raw: ev.raw ?? null } });
		if (ev.slow && !r.instant) {
			await sleep(r, ev.ms * 0.7);
			agent({ type: "tool_execution_update", toolCallId, toolName, partialResult: { details: { retry: ev.slow } } });
			await sleep(r, 1800);
			agent({ type: "tool_execution_update", toolCallId, toolName, partialResult: { details: { retry: null } } });
			await sleep(r, ev.ms * 0.5);
		} else {
			await sleep(r, ev.ms * (model.pace ?? 1));
		}
		agent({ type: "tool_execution_end", toolCallId, toolName, result: { details: { label: ev.done, detail: ev.detail ?? null } }, isError: false, durationMs: r.instant ? ev.ms : performance.now() - t0 });
	}

	async function text(r, md, model, agent) {
		agent({ type: "message_start", message: { role: "assistant", model: model.id } });
		const parts = r.instant ? [md] : md.split(/(?<=\s)/);
		for (const delta of parts) {
			agent({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta } });
			await sleep(r, 16 + Math.random() * 26);
		}
		agent({ type: "message_end", message: { role: "assistant", stopReason: "stop", model: model.id } });
	}

	function abortRun(s) {
		if (!s.run) return;
		s.run.aborted = true;
		s.run.cancel?.();
	}

	// ---------- past chats, played back instantly ----------
	const seeded = (async () => {
		for (const item of SEED) {
			const created = Date.now() - item.daysAgo * 86400000;
			const s = newSession(created);
			await run(s, { text: item.text, attachments: item.attachments }, { instant: true, at: created });
			s.ctx.pending = null;
		}
	})();

	const verifyResult = (tools) => {
		const has = new Set(tools);
		if (has.has("risk")) return { title: "the risk system and the trade ledger agree", detail: "Same total, to the dollar, across every holding.", sources: ["risk", "ledger"] };
		if (has.has("ledger")) return { title: "every trade adds up a second way", detail: "Same net amount. No trade missing or counted twice.", sources: ["ledger", "clients"] };
		if (has.has("trading")) return { title: "the order matches the trade ledger", detail: "Same size, price and time.", sources: ["trading", "ledger"] };
		const apps = tools.filter((t) => t === "google" || t === "microsoft");
		if (apps.length) return { title: "every change is where it should be", detail: "Re-opened the file and compared it cell by cell.", sources: apps };
		return { title: "same result the second time", detail: "Worked it out again a different way.", sources: [] };
	};

	async function workspaceChange(status, ms) {
		ws.status = status;
		announce("workspace");
		await wait(ms);
		ws.status = "ready";
		announce("workspace");
		return { ...ws };
	}

	return checkBackend({
		kind: "mock",
		capabilities,
		auth: {
			mode: capabilities.identity ? "demo" : "none",
			me: async () => (capabilities.identity ? personFrom(store.get(ME_KEY)) : null),
			async signIn(input) {
				const me = personFrom(input);
				if (!me) throw new Error("Enter your work email to sign in.");
				store.set(ME_KEY, { fullName: input?.fullName ?? "", email: input?.email ?? "" });
				return me;
			},
			signOut: async () => store.del(ME_KEY),
		},
		org: async (me) => orgFrom(store.get(BRAND_KEY), me?.email),
		models: async () => ({ models: MODELS.map((m) => ({ ...m })), defaultId: DEFAULT_MODEL }),
		tools: async () => ({ ...TOOL_META, ...(store.get(TOOLS_KEY) ?? {}) }),
		agents: async () => (capabilities.agents ? { agents: AGENTS, starters: HOME_CARDS } : { agents: [], starters: [] }),
		glossary: async () => GLOSSARY,
		sessions: {
			list: async () => {
				await seeded;
				return [...sessions.values()].map((s) => ({ id: s.id, title: s.title, created: s.created, updated: s.updated, running: !!s.run }));
			},
			create: async () => ({ id: newSession().id }),
			history: async (id) => [...session(id).log],
			subscribe(id, onEvent) {
				const s = session(id);
				s.listeners.add(onEvent);
				return () => s.listeners.delete(onEvent);
			},
			async command(id, cmd) {
				const s = session(id);
				if (cmd.type === "prompt") {
					if (s.run) { s.queue.push(cmd); return { disposition: "queued" }; }
					run(s, cmd);
					return { disposition: "started" };
				}
				if (cmd.type === "abort") return abortRun(s), {};
				if (cmd.type === "set_model") return (s.model = cmd.modelId), {};
				if (cmd.type === "set_session_name") return (s.title = cmd.name), emit(s, { type: "state_patch", patch: { sessionName: cmd.name }, at: Date.now() }), {};
				throw new Error(`The mock doesn't handle "${cmd.type}"`);
			},
			async respond(id, answer) {
				session(id).run?.answers.get(answer.id)?.(answer);
			},
		},
		connections: {
			list: async () => (capabilities.connections ? conns.map((c) => ({ ...c })) : []),
			async connect(id) { conn(id).status = "connected"; conn(id).checked = "just now"; announce("connections"); },
			async disconnect(id) { conn(id).status = "signin"; conn(id).checked = null; announce("connections"); },
			act: async () => ({ ok: true, link: "#demo" }),
		},
		workspace: {
			get: async () => ({ ...ws }),
			async restart() {
				for (const s of sessions.values()) abortRun(s);
				return workspaceChange("restarting", 3500);
			},
			restore: async () => workspaceChange("restoring", 3000),
		},
		routines: { list: async () => (capabilities.routines ? ROUTINES.map((r) => ({ ...r })) : []) },
		async verify(sessionId, { tools }) {
			await wait(2600 * (modelOf(session(sessionId).model).pace ?? 1));
			return verifyResult(tools);
		},
		team(hooks, me) {
			const team = createTeam(TEAM.filter((p) => !me?.email || p.email !== me.email), hooks);
			team.seedDirect("gaby", "me", "I'll send you the Q4 fees sheet once it's updated.", 60 * 22);
			team.seedDirect("gaby", "gaby", "Perfect, thanks!", 60 * 21);
			team.seedDirect("sophia", "sophia", "Morning! Orion Trading asked about their balance again. Could you check with pi?", 38);
			return team;
		},
		notifications: async () => (capabilities.routines
			? ROUTINES.filter((r) => r.status === "done" && r.notify).map((r) => ({ title: `Routine finished: ${r.title}`, body: r.result.split(":")[0] + ".", icon: "clock", read: true, at: today(8) }))
			: []),
		on,
		demo: capabilities.demo ? { busyNext: () => (demo.busy = true) } : null,
	});
}
