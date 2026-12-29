// The one seam between the simple UI and whatever runs pi behind it. The UI only ever talks to an object of this shape;
// backend/mock.js (sample data, scripted answers) and backend/piweb.js (pi-web's real server) both provide one.
//
// Chat traffic is pi-web's own wire format, so the real server plugs in without UI changes:
//   events   GET  /api/sessions/:id/events (SSE): { type: "agent_event", event: <pi agent event> }, { type: "state_patch",
//            patch }, { type: "extension_ui_request", request }, { type: "extension_ui_closed", id }, { type: "command_error" }
//   commands POST /api/sessions/:id/command: { type: "prompt", text } | { type: "abort" } | { type: "set_model", ... } | ...
//   answers  POST /api/sessions/:id/ui-response: { id, confirmed? | value? | cancelled? }
// pi agent events used: agent_start, agent_end, message_start, message_update (assistantMessageEvent text_delta),
// message_end (message.stopReason), tool_execution_start/update/end.
//
// Things pi-web doesn't send yet are PROPOSED here, named x_* so they're easy to find and agree on:
//   tool_execution_start.x_label { tool, running, detail, raw }   plain words for a step, before it finishes
//   tool_execution_end.result.details { label, detail }           plain words once it's done
//   extension_ui_request.request.details                          what an approval card needs to show:
//     { kind: "changes", doc, cols, rows, num?, undo? } | { kind: "connect", connection, why }
//   { type: "x_plan", steps: string[] } · { type: "x_progress", index }       the plan in the side panel
//   { type: "x_block", block }      table | source | file { name, size, url } | choices { options } | attach { accept, sample }
//   { type: "x_waiting", on }       the front door's queue on a busy server
//   { type: "x_change_applied", requestId } · { type: "x_change_undone", requestId }
//   prompt.attachments [{ name, size, type, url? }] · prompt.agent · prompt.undoOf (an approval's request id)
//
// Every service beyond chat is optional. The UI shows a feature only when its capability is on, and shows a neutral
// placeholder for anything a backend doesn't know (never a made-up name).

/** What a backend can do. Off = the UI hides that feature. */
export const CAPABILITIES = Object.freeze({
	identity: "Who is signed in (the front door's Google sign-in)",
	team: "Teammates, direct messages, shared chats, checked-by stamps",
	workspace: "Your private workspace: status, storage, restart, restore",
	files: "Attaching files and downloading what pi made",
	connections: "Each person's own Google, Microsoft and Slack sign-ins",
	routines: "Repeat tasks the server runs on a schedule",
	agents: "Ready-made agents and skills",
	verify: "Double-checking an answer against a second source",
	demo: "Demo-only switches (a busy server)",
});

/**
 * @typedef {{ fullName: string, first: string, initials: string, email: string, photo: string | null, color: string }} Person
 * @typedef {{ name: string, logo: string | null }} Org
 * @typedef {{ id: string, name: string, family: string, version: string, color?: string, desc?: string, speed?: number,
 *   recommended?: boolean, provider?: string }} Model
 * @typedef {{ id: string, title: string, created: number, updated: number, running: boolean }} SessionSummary
 * @typedef {{ type: string, at?: number, [k: string]: unknown }} SessionEvent
 * @typedef {{ type: "prompt", text: string, attachments?: object[], agent?: string | null, undoOf?: string, x_retry?: boolean }
 *   | { type: "abort" } | { type: "set_model", modelId: string, provider?: string } | { type: "set_session_name", name: string }} Command
 * @typedef {{ id: string, confirmed?: boolean, value?: string, cancelled?: boolean }} UiResponse
 * @typedef {{ status: "ready" | "restarting" | "restoring", usedMb: number | null, quotaGb: number | null,
 *   keepDays: number | null, restorePoints: { id: string, label: string }[] }} Workspace
 *
 * @typedef {object} Backend
 * @property {"mock" | "piweb"} kind
 * @property {Record<keyof typeof CAPABILITIES, boolean>} capabilities
 * @property {{ mode: "demo" | "redirect" | "none", me(): Promise<Person | null>, signIn(input?: { fullName?: string, email?: string }): Promise<Person | null>,
 *   signOut(): Promise<void> }} auth
 * @property {(me: Person | null) => Promise<Org>} org
 * @property {() => Promise<{ models: Model[], defaultId: string | null }>} models
 * @property {() => Promise<Record<string, { name: string, short: string, color: string, match?: string[] }>>} tools
 *   How the company's tools look: id -> name, badge letter, color, and the prefixes of pi's tool names that belong to it
 *   (e.g. { ledger: { name: "Trade ledger", match: ["trades", "fills"] } }). PROPOSED: served by the server
 *   (GET /api/tools) from whatever tools it gives pi; a tool missing from the table is named from pi's tool name.
 * @property {() => Promise<{ agents: object[], starters: string[] }>} agents
 * @property {() => Promise<{ term: RegExp, title: string, body: string }[]>} glossary
 * @property {{ list(): Promise<SessionSummary[]>, create(): Promise<{ id: string }>, history(id: string): Promise<SessionEvent[]>,
 *   subscribe(id: string, onEvent: (ev: SessionEvent) => void): () => void, command(id: string, cmd: Command): Promise<{ disposition?: string }>,
 *   respond(id: string, answer: UiResponse): Promise<void> }} sessions
 * @property {{ list(): Promise<object[]>, connect(id: string): Promise<void>, disconnect(id: string): Promise<void>,
 *   act(id: string, action: string, payload: object): Promise<{ ok: boolean, link?: string }> }} connections
 * @property {{ get(): Promise<Workspace>, restart(): Promise<Workspace>, restore(pointId: string): Promise<Workspace> }} workspace
 * @property {{ list(): Promise<object[]> }} routines
 * @property {(sessionId: string, ref: { messageId: string, tools: string[] }) => Promise<{ title: string, detail: string, sources: string[] }>} verify
 * @property {(hooks: { chatTitle: (id: string) => string, onChange: () => void, onNotify: (n: object) => void }, me: Person | null) => object} team
 * @property {() => Promise<object[]>} notifications   earlier notifications to show in the bell
 * @property {(topic: "connections" | "workspace", fn: () => void) => () => void} on
 * @property {{ busyNext(): void } | null} demo
 */

const REQUIRED = ["kind", "capabilities", "auth", "org", "models", "tools", "agents", "glossary", "sessions", "connections", "workspace", "routines", "verify", "team", "notifications", "on"];
const SESSION_CALLS = ["list", "create", "history", "subscribe", "command", "respond"];

/** Checks a backend at the boundary, so a wrong one fails loudly at startup instead of half-way through a chat. */
export function checkBackend(b) {
	const missing = [
		...REQUIRED.filter((k) => b?.[k] === undefined),
		...SESSION_CALLS.filter((k) => typeof b?.sessions?.[k] !== "function").map((k) => `sessions.${k}`),
		...Object.keys(CAPABILITIES).filter((k) => typeof b?.capabilities?.[k] !== "boolean").map((k) => `capabilities.${k}`),
	];
	if (missing.length) throw new Error(`Backend "${b?.kind ?? "?"}" is missing: ${missing.join(", ")}`);
	return b;
}

/** A team service that has nobody in it, for backends without one: the UI can call it freely and gets empty answers. */
export const NO_TEAM = Object.freeze({
	people: () => [], person: () => null, suggest: () => null, thread: () => [], viewersOf: () => [], checkOf: () => null, directThreads: () => [],
	sendDirect() {}, sendInChat() {}, share() {},
});
