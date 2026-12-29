// Simple-layout UI: a Claude-style chat for non-technical teammates. It knows nothing about where its data comes from:
// everything goes through one backend (backend/contract.js), the mock with sample data or pi-web's real server. Chat
// arrives as pi-web's own events; features a backend doesn't offer are hidden; anything unknown gets a placeholder.
import { icon } from "./icons.js";
import { makePi, setMood, boop, followCursor, PI_LINES } from "./pi.js";
import { $, el, svg, spinner, fill, fmtTime, fmtWhen, fmtStamp, popover, closePopover, menuList } from "./dom.js";
import { createNotifier, askBrowserPermission, browserSupport } from "./notify.js";
import { pickBackend } from "./backend/index.js";
import { NO_TEAM } from "./backend/contract.js";

const app = $("#app");
const viewEl = $("#view");
const panelEl = $("#panel");
const panelBody = $("#panel-body");
const scrim = $("#scrim");
const modalEl = $("#modal");
const fileInput = $("#file-input");

// ---------- settings ----------
const SETTINGS_KEY = "pi-simple.settings";
const settings = { theme: "system", model: null, advanced: false, rail: false, palette: "forest", lively: false, notify: false };
const PALETTES = [["forest", "Forest"], ["ocean", "Ocean"], ["sunset", "Sunset"], ["lavender", "Lavender"], ["sakura", "Sakura"], ["graphite", "Graphite"]];
try {
	Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
} catch {}
// ---------- the backend: the one place data comes from ----------
const backend = pickBackend();
const caps = backend.capabilities;
const [{ models: MODELS, defaultId: DEFAULT_MODEL }, TOOL_META, { agents: AGENTS, starters: HOME_CARDS }, GLOSSARY, ROUTINE_LIST, CONNECTION_LIST, WORKSPACE] = await Promise.all([
	backend.models(), backend.tools(), backend.agents(), backend.glossary(), backend.routines.list(), backend.connections.list(), backend.workspace.get(),
]);
const PLACEHOLDER_MODEL = { id: "", name: "Default model", family: "Default", version: "", color: "#8a8f98", desc: "" };
if (!MODELS.some((m) => m.id === settings.model)) settings.model = DEFAULT_MODEL ?? MODELS[0]?.id ?? null;
delete settings.mode;
const modelOf = (id) => MODELS.find((m) => m.id === id) ?? MODELS.find((m) => m.id === DEFAULT_MODEL) ?? MODELS[0] ?? PLACEHOLDER_MODEL;
const currentModel = () => modelOf(settings.model);
/** Who is signed in and whose pi this is: from the backend, null / empty until known. */
let me = await backend.auth.me();
let org = await backend.org(me);
function saveSettings() {
	try {
		localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
	} catch {}
	applyTheme();
}
function applyTheme() {
	const dark = settings.theme === "dark" || (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
	document.documentElement.dataset.theme = dark ? "dark" : "light";
	document.documentElement.dataset.palette = PALETTES.some(([id]) => id === settings.palette) ? settings.palette : "forest";
	document.documentElement.classList.toggle("calm", !settings.lively);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

// ---------- state ----------
let conns = CONNECTION_LIST;
const conn = (id) => conns.find((c) => c.id === id);
const connPill = (c) =>
	el("button", { class: `conn-pill${c.status === "connected" ? "" : " signin"}`, title: c.status === "connected" ? `${c.name}: ${c.access}` : `${c.name}: needs your sign-in`, onclick: () => go("connections") },
		el("span", { class: "tool-badge", style: `background:${c.color};min-width:18px;height:18px;font-size:9px;border-radius:5px`, text: c.short }),
		c.provider, c.status === "connected" ? null : el("span", { class: "sg", text: "sign in" }), el("span", { class: "st" }));
const newDraft = () => ({ text: "", attachments: [], agent: null });
let uid = 0;
const nid = () => `m${++uid}`;

const state = {
	chats: [],
	currentId: null,
	view: "home",
	panelOpen: innerWidth > 1100,
	search: "",
	ws: WORKSPACE,
	homeDraft: newDraft(),
	agentFilter: "all",
	agentSearch: "",
	personId: null,
	panelTab: "chat",
	drafts: {},
	routines: ROUTINE_LIST,
};
let active = { list: null, scroll: null, composer: null };
let openMenuRef = null;

/** A chat as the UI draws it, built up from the backend's events for that session. */
function newChat(summary) {
	return {
		id: summary.id, title: summary.title || "New chat", created: new Date(summary.created), updated: new Date(summary.updated), messages: [],
		plan: null, planState: [], files: [], tools: new Set(), running: false, model: null, unsub: null, draft: newDraft(),
	};
}
const currentChat = () => state.chats.find((c) => c.id === state.currentId) ?? null;
const chatById = (id) => state.chats.find((c) => c.id === id) ?? null;
let booted = false;
const viewing = (chat) => state.view === "chat" && state.currentId === chat?.id && !document.hidden && document.hasFocus();

const notifier = createNotifier({
	browserOn: () => settings.notify,
	icon: org.logo ?? undefined,
	onChange: () => booted && renderTopbar(),
	onOpen: (it) => {
		if (it.personId) return openPerson(it.personId);
		if (!it.chatId) return;
		if (it.icon === "chat" || it.icon === "shieldCheck") { state.panelOpen = true; state.panelTab = "team"; }
		openChat(it.chatId);
	},
});
const teamHooks = {
	chatTitle: (id) => chatById(id)?.title ?? "a chat",
	onChange: () => {
		if (!booted) return;
		keepFocus(() => {
			renderTopbar();
			if (state.view === "person") renderView();
			if (state.view === "chat" && currentChat()) {
				const chat = currentChat();
				renderPanel();
				chat.messages.filter((m) => m.role === "assistant").forEach((m) => refresh(chat, m));
			}
		});
	},
	onNotify: (n) => {
		const seen = n.personId ? state.view === "person" && state.personId === n.personId : viewing(chatById(n.chatId)) && state.panelOpen && state.panelTab === "team";
		if (seen && !document.hidden) return;
		notifier.push(n);
		if (!document.hidden) toast(`${n.title}: ${n.body}`);
	},
};
const team = caps.team ? backend.team(teamHooks, me) : NO_TEAM;
/** Re-render without losing the caret in a side-chat or direct-message box. */
function keepFocus(fn) {
	const key = document.activeElement?.dataset?.draft;
	fn();
	if (!key) return;
	const box = document.querySelector(`[data-draft="${key}"]`);
	if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
}

// ---------- small helpers ----------
function escapeHtml(s) {
	return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function inline(s) {
	return s
		.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
		.replace(/`([^`]+)`/g, "<code>$1</code>")
		.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => `<a href="${u}"${u.startsWith("#") ? "" : ' target="_blank" rel="noopener"'}>${t}</a>`);
}
function md(src) {
	return escapeHtml(src)
		.split(/\n{2,}/)
		.map((p) => {
			const lines = p.split("\n");
			return lines.every((l) => /^- /.test(l))
				? `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>`
				: `<p>${lines.map(inline).join("<br>")}</p>`;
		})
		.join("");
}
const fmtSize = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const fmtMs = (ms) => `${(ms / 1000).toFixed(1)}s`;
const fileKind = (name) => {
	const ext = (/\.(\w+)$/.exec(name)?.[1] ?? "").toLowerCase();
	return ext === "pdf" ? ["pdf", "PDF"] : ext === "csv" ? ["csv", "CSV"] : ext.startsWith("xls") ? ["csv", "XLS"] : ["other", ext.toUpperCase().slice(0, 4) || "FILE"];
};
const joinNames = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** How a tool looks, from the backend's table; an unknown tool still gets a neutral badge. */
const toolMeta = (id) => TOOL_META[id] ?? { name: String(id ?? "Tool").length <= 4 ? String(id ?? "").toUpperCase() : `${String(id)[0].toUpperCase()}${String(id).slice(1)}`, short: String(id ?? "?")[0].toUpperCase(), color: "#64748b" };
/** pi's own tools (files, shell) aren't company tools, so they never show under "Tools used". */
const BUILT_IN_TOOLS = new Set(["read", "write", "edit", "bash", "grep", "find", "ls"]);
/**
 * Which tool a call belongs to, from the name pi called it by: a backend table entry whose id or `match` prefixes fit
 * ("ledger_trades", "ledger.trades" -> "ledger"), else the name's own prefix ("crm_lookup" -> "crm"). Works for whatever
 * tools the server gives pi, with no list in the UI.
 */
function toolFor(toolName) {
	const n = String(toolName ?? "").toLowerCase().replace(/\(.*$/, "");
	if (!n || BUILT_IN_TOOLS.has(n)) return null;
	const fits = (m) => n === m || [".", "_", "/", ":"].some((sep) => n.startsWith(`${m}${sep}`));
	const hit = Object.entries(TOOL_META).find(([id, t]) => [id, ...(t.match ?? [])].some(fits));
	if (hit) return hit[0];
	const prefix = n.split(/[._/:]/)[0];
	return prefix && prefix !== n ? prefix : n;
}
const badge = (toolId) => {
	const t = toolMeta(toolId);
	return el("span", { class: "tool-badge", style: `background:${t.color}`, title: t.name, text: t.short });
};
const isNarrow = () => innerWidth <= 1100;
const isPhone = () => innerWidth <= 820;

let toastTimer;
function toast(text) {
	const t = $("#toast");
	t.textContent = text;
	t.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => (t.hidden = true), 2400);
}

function pickFiles(accept, cb) {
	fileInput.accept = accept || "";
	fileInput.onchange = () => {
		cb([...fileInput.files].map((f) => ({ name: f.name, size: f.size, type: f.type, file: f })));
		fileInput.value = "";
	};
	fileInput.click();
}

/** Saves a file: a URL from the backend (its files service) or a file still in the browser. */
function download(name, src) {
	if (!src) return toast("This file can't be downloaded from here");
	const url = typeof src === "string" ? src : URL.createObjectURL(src);
	const a = el("a", { href: url, download: name });
	document.body.append(a);
	a.click();
	a.remove();
	if (typeof src !== "string") setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ---------- composer ----------
const SAMPLE_PDF = { name: "Client agreement.pdf", size: 248000, type: "application/pdf" };

function composer({ draft, big = false, placeholder, onSend, chat = null }) {
	const root = el("div", { class: `composer${big ? " big" : ""}` });
	const chips = el("div", { class: "cmp-chips" });
	const ta = el("textarea", { rows: "1", placeholder, "aria-label": "Message pi" });
	ta.value = draft.text;
	const plusBtn = el("button", { class: "cmp-btn", title: "Attach files", "aria-label": "Attach files", html: icon("plus") });
	const atBtn = el("button", { class: "cmp-btn", title: "Use one of your apps", html: `${icon("at")}<span class="lbl">Apps</span>` });
	const modelBtn = el("button", { class: "cmp-btn model-btn", "aria-haspopup": "listbox", "aria-expanded": "false" });
	const drawModel = () => {
		const m = currentModel();
		modelBtn.title = `Model: ${m.name}`;
		modelBtn.setAttribute("aria-label", `Model: ${m.name}. Change model`);
		fill(modelBtn, el("span", { class: "mdl-dot", style: `background:${m.color}` }), el("span", { class: "mdl-fam", text: m.family }), el("span", { class: "mdl-ver", text: ` ${m.version}` }), svg("chevron"));
	};
	drawModel();
	const send = el("button", { class: "send", "aria-label": "Send" });
	root.append(chips, ta, el("div", { class: "cmp-bar" }, plusBtn, atBtn, modelBtn, el("span", { class: "grow" }), send));

	let menu = null;

	function drawChips() {
		const agent = AGENTS.find((a) => a.id === draft.agent);
		fill(chips, 
			agent
				? el("span", { class: "chip agent" }, svg(agent.icon), el("span", { class: "n", text: agent.name }),
						el("button", { "aria-label": `Stop using ${agent.name}`, html: icon("x"), onclick: () => { draft.agent = null; drawChips(); } }))
				: null,
			...draft.attachments.map((a, i) =>
				el("span", { class: "chip" }, fileIconSmall(a.name), el("span", { class: "n", text: a.name }), el("span", { class: "s", text: fmtSize(a.size) }),
					el("button", { "aria-label": `Remove ${a.name}`, html: icon("x"), onclick: () => { draft.attachments.splice(i, 1); drawChips(); updateSend(); } }))),
		);
	}
	function updateSend() {
		const running = !!chat?.running;
		const has = ta.value.trim() || draft.attachments.length;
		if (running && !has) {
			send.className = "send stop";
			send.innerHTML = icon("stop");
			send.setAttribute("aria-label", "Stop");
			send.title = "Stop (Esc)";
			send.disabled = false;
		} else {
			send.className = "send";
			send.innerHTML = icon("send");
			send.setAttribute("aria-label", "Send");
			send.title = running ? "Send. pi reads it when it's free." : "Send (Enter)";
			send.disabled = !has;
		}
		ta.placeholder = running ? "Add something. pi reads it when it's free." : placeholder;
	}
	function autosize() {
		ta.style.height = "auto";
		ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
	}
	function submit() {
		const text = ta.value.trim();
		if (!text && !draft.attachments.length) return;
		const payload = { text: text || "Here's the file.", attachments: draft.attachments, agent: draft.agent };
		Object.assign(draft, newDraft());
		ta.value = "";
		autosize();
		drawChips();
		closeMenu();
		updateSend();
		onSend(payload);
	}
	function addFiles(list) {
		draft.attachments.push(...list);
		drawChips();
		updateSend();
		ta.focus();
	}

	// menus: "+" (attach), "@" (tools), "/" (agents & skills)
	function closeMenu() {
		menu?.el.remove();
		menu = null;
		modelBtn.setAttribute("aria-expanded", "false");
		if (openMenuRef?.root === root) openMenuRef = null;
	}
	function showMenu(kind, head, items, token) {
		closeMenu();
		const box = el("div", { class: `menu${kind === "+" ? " small" : kind === "model" ? " model" : ""}`, role: "listbox" });
		menu = { el: box, items, sel: 0, kind, token };
		const draw = () =>
			fill(box, 
				head ? el("div", { class: "menu-head", text: head }) : null,
				items.length ? null : el("div", { class: "menu-empty", text: "Nothing matches" }),
				...items.map((it, i) => [
					it.group && it.group !== items[i - 1]?.group ? el("div", { class: "menu-head", text: it.group }) : null,
					el("button", { class: `menu-item${i === menu.sel ? " sel" : ""}${it.on ? " on" : ""}`, role: "option", "aria-selected": it.on ? "true" : null, onmousedown: (e) => e.preventDefault(), onclick: () => { closeMenu(); it.pick(); } },
						it.badge ? el("span", { class: "tool-badge", style: `background:${it.badge.color};min-width:28px;height:28px;border-radius:8px;font-size:11px`, text: it.badge.short }) : el("span", { class: "mi-icon" }, svg(it.icon)),
						el("span", { class: "mi-text" }, el("div", { class: "mi-t" }, it.title, it.tag ? el("span", { class: "mi-tag", text: it.tag }) : null), it.desc ? el("div", { class: "mi-d", text: it.desc }) : null),
						it.trail ?? null)]),
			);
		menu.draw = draw;
		draw();
		root.append(box);
		openMenuRef = { root, close: closeMenu };
	}
	function replaceToken(token, insert) {
		const v = ta.value;
		ta.value = v.slice(0, token.start) + insert + v.slice(token.end);
		draft.text = ta.value;
		const pos = token.start + insert.length;
		ta.setSelectionRange(pos, pos);
	}
	function openTyped(kind, query, token) {
		const q = query.toLowerCase();
		const typed = !!token;
		if (kind === "/") {
			const items = AGENTS.filter((a) => a.name.toLowerCase().includes(q)).map((a) => ({
				icon: a.icon, title: a.name, desc: a.desc,
				pick: () => { replaceToken(token, ""); draft.agent = a.id; drawChips(); updateSend(); ta.focus(); },
			}));
			if (typed && !items.length) return closeMenu();
			showMenu("/", "Agents & skills", items, token);
		} else {
			const items = conns.filter((c) => `${c.name} ${c.what}`.toLowerCase().includes(q)).map((c) => ({
				badge: c, title: c.name,
				desc: c.status === "connected" ? c.what : `${c.what} · sign in first`,
				pick: () => { if (token) replaceToken(token, `@${c.name} `); else { ta.value = `${ta.value.replace(/\s*$/, "")}${ta.value.trim() ? " " : ""}@${c.name} `; draft.text = ta.value; } autosize(); updateSend(); ta.focus(); },
			}));
			if (typed && !items.length) return closeMenu();
			showMenu("@", "Your apps", items, token);
		}
	}
	function checkMenu() {
		const before = ta.value.slice(0, ta.selectionStart);
		const m = /(^|\s)([/@])(\w*)$/.exec(before);
		if (m) openTyped(m[2], m[3], { start: before.length - m[3].length - 1, end: ta.selectionStart });
		else if (menu && menu.kind !== "+") closeMenu();
	}

	plusBtn.onclick = () => {
		if (menu?.kind === "+") return closeMenu();
		showMenu("+", null, [
			{ icon: "paperclip", title: "Upload files", desc: "PDF, Excel, CSV, Word or images", pick: () => pickFiles("", addFiles) },
			...[["google", "Google Drive", "Drive"], ["microsoft", "OneDrive", "OneDrive"]].filter(([id]) => conn(id)).map(([id, title, where]) => ({
				icon: "folder", title: `From ${title}`,
				desc: conn(id).status === "connected" ? `Pick a file from your ${where}` : `Sign in to ${conn(id).provider} first`,
				pick: () => (conn(id).status === "connected" ? toast(`Demo: the ${title} picker would open here`) : go("connections")),
			})),
			{ icon: "fileText", title: "Use a sample PDF", desc: "For trying out the PDF skill", pick: () => addFiles([{ ...SAMPLE_PDF }]) },
		]);
	};
	atBtn.onclick = () => (menu?.kind === "@" ? closeMenu() : openTyped("@", "", null));
	plusBtn.hidden = !caps.files;
	atBtn.hidden = !caps.connections || !conns.length;
	modelBtn.hidden = !MODELS.length;
	modelBtn.onclick = () => {
		if (menu?.kind === "model") return closeMenu();
		const speedBars = (n) => el("span", { class: "mi-speed", title: ["", "Slowest", "Slower", "Fast", "Fastest"][n] }, [1, 2, 3, 4].map((i) => el("i", { class: i <= n ? "on" : "" })));
		showMenu("model", "Claude model", MODELS.map((m) => ({
			badge: { color: m.color, short: m.family[0] }, title: m.name, desc: m.desc, tag: m.recommended ? "Recommended" : null, on: m.id === settings.model,
			trail: el("span", { class: "mi-trail" }, speedBars(m.speed), m.id === settings.model ? el("span", { class: "mi-check" }, svg("check")) : null),
			pick: () => { settings.model = m.id; saveSettings(); drawModel(); toast(`pi will use ${m.name}`); ta.focus(); },
		})));
		menu.el.style.left = `${Math.max(8, modelBtn.offsetLeft - 8)}px`;
		modelBtn.setAttribute("aria-expanded", "true");
	};
	send.onclick = () => (send.classList.contains("stop") ? stopChat(chat) : submit());
	ta.addEventListener("input", () => {
		draft.text = ta.value;
		autosize();
		updateSend();
		checkMenu();
	});
	ta.addEventListener("keydown", (e) => {
		if (menu && menu.items.length && ["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(e.key)) {
			e.preventDefault();
			if (e.key === "ArrowDown") menu.sel = (menu.sel + 1) % menu.items.length;
			else if (e.key === "ArrowUp") menu.sel = (menu.sel - 1 + menu.items.length) % menu.items.length;
			else {
				const it = menu.items[menu.sel];
				closeMenu();
				it.pick();
				return;
			}
			menu.draw();
			return;
		}
		if (e.key === "Escape" && menu) {
			e.stopPropagation();
			closeMenu();
			return;
		}
		if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			submit();
		}
	});

	drawChips();
	updateSend();
	requestAnimationFrame(autosize);
	return {
		root, addFiles, updateSend,
		focus: (select = false) => { ta.focus(); if (select) ta.select(); else ta.setSelectionRange(ta.value.length, ta.value.length); },
		refresh: () => { ta.value = draft.text; drawChips(); updateSend(); autosize(); },
	};
}

function fileIconSmall(name) {
	const [k, label] = fileKind(name);
	return el("span", { class: `file-icon ${k}`, style: "width:22px;height:22px;font-size:7.5px;border-radius:5px", text: label });
}

// ---------- conversation: commands go to the backend, pi-web events come back ----------
/** Draws a session's live events as they arrive. */
function follow(chat) {
	chat.unsub?.();
	chat.unsub = backend.sessions.subscribe(chat.id, (ev) => applyEvent(chat, ev, { live: true }));
}

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((c) => c.type === "text").map((c) => c.text).join(""));
const plainAttachment = ({ file, ...a }) => a;

function sendMessage(chat, payload) {
	const msg = { id: nid(), role: "user", text: payload.text, attachments: payload.attachments ?? [], agent: payload.agent ?? null, local: true, at: Date.now() };
	chat.files.push(...msg.attachments.map((a) => ({ dir: "in", ...a })));
	chat.updated = new Date();
	chat.messages.push(msg);
	sendPrompt(chat, msg, { undoOf: payload.undoOf });
}

async function sendPrompt(chat, msg, extra = {}) {
	if (chat.running) msg.queued = true;
	refresh(chat, msg);
	renderSidebar();
	try {
		if (settings.model && chat.model !== settings.model) {
			await backend.sessions.command(chat.id, { type: "set_model", modelId: settings.model });
			chat.model = settings.model;
		}
		const res = await backend.sessions.command(chat.id, {
			type: "prompt", text: msg.text, attachments: msg.attachments.map(plainAttachment), agent: msg.agent, undoOf: extra.undoOf, x_retry: extra.retry || undefined,
		});
		if (res?.disposition === "queued" && !msg.queued) { msg.queued = true; refresh(chat, msg); }
	} catch (e) {
		msg.queued = false;
		msg.failed = e.message ?? String(e);
		refresh(chat, msg);
	}
}

function stopChat(chat) {
	if (!chat?.running) return;
	backend.sessions.command(chat.id, { type: "abort" }).catch((e) => toast(`Couldn't stop: ${e.message}`));
}

/** Your answer to something pi asked (an approval, a sign-in, a question), sent back the way pi-web takes it. */
function answerRequest(chat, block, response) {
	backend.sessions.respond(chat.id, { id: block.requestId, ...response }).catch((e) => toast(`Couldn't send your answer: ${e.message}`));
}
function decide(chat, b, approve) {
	b.state = approve ? "approved" : "cancelled";
	b.at = Date.now();
	if (!approve) chat.planState = chat.planState.map((s) => (s === "done" ? s : "stopped"));
	refresh(chat, b.msg);
	renderSidebar();
	answerRequest(chat, b, { confirmed: approve });
}
function connectAnswer(chat, b, yes) {
	b.state = yes ? "done" : "declined";
	if (!yes) chat.planState = chat.planState.map(() => "stopped");
	refresh(chat, b.msg);
	renderSidebar();
	answerRequest(chat, b, { value: (yes ? b.options?.[0] : b.options?.[1]) ?? (yes ? "connect" : "decline") });
}

const currentRun = (chat) => chat.messages.findLast((m) => m.role === "assistant" && m.status === "running") ?? null;
const findBlock = (chat, pred) => {
	for (const m of chat.messages) for (const b of m.blocks ?? []) if (pred(b)) return b;
	return null;
};
const findStep = (chat, id) => {
	for (const m of chat.messages) for (const b of m.blocks ?? []) if (b.kind === "steps") for (const st of b.steps) if (st.id === id) return st;
	return null;
};
/** Turns a tool's name into plain words when the backend didn't send any: "risk.balances" -> "Risk balances". */
const plainLabel = (name) => {
	const words = String(name ?? "").replace(/\(.*$/, "").replace(/[._/-]+/g, " ").trim();
	return words ? `${words[0].toUpperCase()}${words.slice(1)}` : "Working";
};

function startRun(chat, at) {
	const prev = chat.messages.filter((m) => m.role === "assistant").at(-1);
	if (prev) for (const b of prev.blocks) if (b.kind === "choices" || b.kind === "attach") b.used = true;
	if (prev) paint(chat, prev);
	const msg = { id: nid(), role: "assistant", blocks: [], status: "running", feedback: null, model: chat.model ?? settings.model, at };
	chat.messages.push(msg);
	chat.running = true;
	paint(chat, msg);
	return msg;
}
const runMsg = (chat, at) => currentRun(chat) ?? startRun(chat, at);

/** Redraws one message and the sidebar, once the page is up (old chats replay silently at startup). */
function paint(chat, msg) {
	if (!booted) return;
	refresh(chat, msg);
	renderSidebar();
}

/** One event from the backend, in pi-web's format, applied to the chat. Unknown events are ignored. */
function applyEvent(chat, ev, { live }) {
	const at = ev.at ?? Date.now();
	chat.updated = new Date(at);
	if (ev.type === "agent_event") return onAgentEvent(chat, ev.event ?? {}, at, live);
	const msg = currentRun(chat);
	switch (ev.type) {
		case "state_patch":
			if (ev.patch?.sessionName) { chat.title = ev.patch.sessionName; if (booted) { renderSidebar(); renderTopbar(); } }
			return;
		case "x_plan":
			chat.plan = ev.steps;
			chat.planState = ev.steps.map(() => "todo");
			return booted && renderPanel();
		case "x_progress":
			chat.planState = (chat.plan ?? []).map((_, j) => (j < ev.index ? "done" : j === ev.index ? "running" : "todo"));
			return booted && renderPanel();
		case "x_block": {
			const m = runMsg(chat, at);
			m.blocks.push({ ...ev.block });
			if (ev.block.kind === "file") chat.files.push({ dir: "out", name: ev.block.name, size: ev.block.size, url: ev.block.url });
			return paint(chat, m);
		}
		case "x_waiting": {
			const m = runMsg(chat, at);
			m.blocks = m.blocks.filter((b) => b.kind !== "queue");
			if (ev.on) m.blocks.push({ kind: "queue" });
			return paint(chat, m);
		}
		case "extension_ui_request": return onRequest(chat, runMsg(chat, at), ev.request, at, live);
		case "extension_ui_closed": {
			const b = findBlock(chat, (x) => x.requestId === ev.id);
			if (b?.state === "pending") { b.state = "closed"; paint(chat, b.msg); }
			return;
		}
		case "x_change_applied": {
			const b = findBlock(chat, (x) => x.requestId === ev.requestId);
			if (b) { b.state = "approved"; b.applied = true; b.at ??= at; paint(chat, b.msg); }
			return;
		}
		case "x_change_undone": {
			const b = findBlock(chat, (x) => x.requestId === ev.requestId);
			if (b) { b.undone = true; b.undoing = false; paint(chat, b.msg); }
			return;
		}
		case "command_error":
			if (msg) { msg.blocks.push({ kind: "note", text: `Something went wrong: ${ev.message ?? "unknown error"}` }); paint(chat, msg); }
			return;
		default:
			return;
	}
}

function onAgentEvent(chat, e, at, live) {
	switch (e.type) {
		case "agent_start": startRun(chat, at); return;
		case "message_start":
			if (e.message?.role === "user") return onUserMessage(chat, e.message, at);
			if (e.message?.role === "assistant" && e.message.model) runMsg(chat, at).model = e.message.model;
			return;
		case "message_update": {
			const d = e.assistantMessageEvent;
			if (d?.type !== "text_delta") return;
			const msg = runMsg(chat, at);
			let b = msg.blocks.at(-1);
			if (b?.kind !== "text" || !b.streaming) { b = { kind: "text", md: "", streaming: true }; msg.blocks.push(b); }
			b.md += d.delta;
			return paint(chat, msg);
		}
		case "message_end": {
			const msg = currentRun(chat);
			if (!msg) return;
			const b = msg.blocks.at(-1);
			if (b?.kind === "text") b.streaming = false;
			if (e.message?.stopReason === "aborted") msg.aborted = true;
			if (e.message?.model) msg.model = e.message.model;
			return paint(chat, msg);
		}
		case "tool_execution_start": {
			const msg = runMsg(chat, at);
			let block = msg.blocks.at(-1);
			if (block?.kind !== "steps") { block = { kind: "steps", steps: [], open: false }; msg.blocks.push(block); }
			const x = e.x_label ?? {};
			const running = x.running ?? `${plainLabel(e.toolName)}…`;
			block.steps.push({ id: e.toolCallId, msg, tool: x.tool ?? toolFor(e.toolName), label: running, runLabel: running, detail: x.detail ?? null,
				raw: x.raw ?? `${e.toolName}(${Object.keys(e.args ?? {}).length ? JSON.stringify(e.args) : ""})`, state: "running" });
			return paint(chat, msg);
		}
		case "tool_execution_update": {
			const st = findStep(chat, e.toolCallId);
			const retry = e.partialResult?.details?.retry;
			if (!st || retry === undefined) return;
			st.state = retry ? "retry" : "running";
			st.label = retry || st.runLabel;
			return paint(chat, st.msg);
		}
		case "tool_execution_end": {
			const st = findStep(chat, e.toolCallId);
			if (!st) return;
			const d = e.result?.details ?? {};
			st.state = "done";
			st.label = d.label ?? st.runLabel.replace(/…$/, "");
			st.detail = d.detail ?? st.detail;
			st.ms = e.durationMs ?? null;
			if (e.isError) st.detail = `${st.detail ? `${st.detail} · ` : ""}didn't work`;
			if (st.tool) chat.tools.add(st.tool);
			return paint(chat, st.msg);
		}
		case "agent_end": {
			const msg = currentRun(chat);
			chat.running = false;
			if (!msg) return booted && renderSidebar();
			if (msg.aborted) markStopped(chat, msg);
			else {
				msg.status = "done";
				msg.doneAt = at;
				if (live && !viewing(chat)) notifier.push({ title: "pi finished", body: chat.title, chatId: chat.id, icon: "check" });
			}
			paint(chat, msg);
			if (booted) renderSidebar();
			return;
		}
		default:
			return;
	}
}

/** A user message the backend saw: one we sent (now confirmed or picked up from the queue), or one from elsewhere. */
function onUserMessage(chat, m, at) {
	const text = textOf(m.content);
	const queued = chat.messages.find((x) => x.role === "user" && x.queued);
	if (queued) { queued.queued = false; queued.local = false; return paint(chat, queued); }
	const mine = chat.messages.findLast((x) => x.role === "user" && x.local && x.text === text);
	if (mine) { mine.local = false; return; }
	const msg = { id: nid(), role: "user", text, attachments: m.x_attachments ?? [], agent: m.x_agent ?? null, at };
	chat.files.push(...msg.attachments.map((a) => ({ dir: "in", ...a })));
	chat.messages.push(msg);
	paint(chat, msg);
}

/** pi asking you something mid-run: approve a change, sign in to an app, or a plain question. */
function onRequest(chat, msg, req, at, live) {
	const d = req.details ?? {};
	const base = { requestId: req.id, state: "pending", msg, at };
	const block =
		d.kind === "changes" ? { ...base, kind: "approval", title: req.title, desc: req.message, cols: d.cols, rows: d.rows, num: d.num ?? undefined, doc: d.doc, undo: d.undo }
		: d.kind === "connect" ? { ...base, kind: "connect", tool: d.connection, why: d.why, options: req.options }
		: { ...base, kind: "ask", method: req.method, title: req.title, message: req.message ?? null, options: req.options ?? null, placeholder: req.placeholder ?? req.prefill ?? "" };
	msg.blocks.push(block);
	paint(chat, msg);
	if (!live || viewing(chat)) return;
	const signIn = block.kind === "connect";
	notifier.push({ title: signIn ? "pi needs you to sign in" : "pi needs your OK", body: `${chat.title}: ${signIn ? conn(block.tool)?.name ?? block.tool : req.title}`, chatId: chat.id, icon: "alert" });
}

/** A plain question from pi (pi-web's confirm, select, input or editor), for anything without a richer card. */
function renderAsk(chat, msg, b) {
	const reply = (response, label) => { b.state = "answered"; b.answer = label; refresh(chat, msg); renderSidebar(); answerRequest(chat, b, response); };
	const field = b.method === "input" || b.method === "editor" ? el(b.method === "editor" ? "textarea" : "input", { class: "select", placeholder: b.placeholder, "aria-label": b.title }) : null;
	return el("div", { class: `action-card${b.state === "pending" ? " pending" : ""}` },
		el("div", { class: "ac-head" }, el("span", { class: "ac-icon" }, svg("help")),
			el("div", {}, el("div", { class: "ac-title", text: b.title }), b.message ? el("div", { class: "ac-desc", text: b.message }) : null)),
		b.state !== "pending"
			? el("div", { class: "ac-result ok" }, svg(b.state === "closed" ? "clock" : "check"), b.state === "closed" ? "No longer waiting for an answer." : `You answered: ${b.answer}`)
			: el("div", { class: "ac-actions" },
					b.method === "confirm" ? [
						el("button", { class: "btn primary", onclick: () => reply({ confirmed: true }, "Yes") }, "Yes"),
						el("button", { class: "btn ghost", onclick: () => reply({ confirmed: false }, "No") }, "No"),
					] : b.method === "select" ? (b.options ?? []).map((o, i) => el("button", { class: i ? "btn" : "btn primary", onclick: () => reply({ value: o }, o) }, o))
					: [field, el("button", { class: "btn primary", onclick: () => reply({ value: field.value }, field.value || "(empty)") }, "Send"),
						el("button", { class: "btn ghost", onclick: () => reply({ cancelled: true }, "Skipped") }, "Skip")]));
}

function markStopped(chat, msg) {
	for (const b of msg.blocks) {
		if (b.kind === "steps") for (const s of b.steps) if (s.state === "running" || s.state === "retry") { s.state = "stopped"; s.label = s.runLabel.replace(/…$/, ""); }
		if (b.kind === "text") b.streaming = false;
		if (WAITS_ON_YOU.has(b.kind) && b.state === "pending") b.state = b.kind === "connect" ? "declined" : "cancelled";
	}
	if (chat.plan) chat.planState = chat.planState.map((s) => (s === "done" ? s : "stopped"));
	msg.blocks.push({ kind: "note", text: "Stopped. Nothing else was done." });
	msg.status = "stopped";
}

function retry(chat, msg) {
	if (chat.running) return;
	const i = chat.messages.indexOf(msg);
	const user = chat.messages.slice(0, i).findLast((m) => m.role === "user");
	if (!user) return;
	chat.messages = chat.messages.filter((m) => m !== msg);
	chat.files = chat.files.filter((f) => !msg.blocks.some((b) => b.kind === "file" && b.url === f.url));
	active.list?.querySelector(`[data-id="${msg.id}"]`)?.remove();
	user.local = true;
	sendPrompt(chat, user, { retry: true });
}

// ---------- rendering: messages ----------
function refresh(chat, msg) {
	if (state.view !== "chat" || state.currentId !== chat.id || !active.list) {
		renderPanel();
		return;
	}
	const scroll = active.scroll;
	const near = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 140;
	const node = renderMessage(chat, msg);
	const old = active.list.querySelector(`[data-id="${msg.id}"]`);
	if (old) old.replaceWith(node);
	else active.list.append(node);
	if (near) scroll.scrollTop = scroll.scrollHeight;
	active.composer?.updateSend();
	renderPanel();
	renderTopbar();
}

function renderMessage(chat, msg) {
	if (msg.role === "user") {
		const agent = AGENTS.find((a) => a.id === msg.agent);
		return el("div", { class: "msg user", "data-id": msg.id },
			msg.attachments.length || agent
				? el("div", { class: "cmp-chips" },
						agent ? el("span", { class: "chip agent" }, svg(agent.icon), el("span", { class: "n", text: agent.name })) : null,
						msg.attachments.map((a) => el("span", { class: "chip" }, fileIconSmall(a.name), el("span", { class: "n", text: a.name }), el("span", { class: "s", text: fmtSize(a.size) }))))
				: null,
			el("div", { class: "bubble", text: msg.text }),
			msg.queued ? el("div", { class: "queued-note", text: "Sent while pi was working. It'll read this next." }) : null,
			msg.failed ? el("div", { class: "queued-note", style: "color:var(--danger)", text: `Not sent: ${msg.failed}` }) : null);
	}
	const body = el("div", { class: "msg-body" }, msg.blocks.map((b) => renderBlock(chat, msg, b)));
	const last = msg.blocks.at(-1);
	const busy = last && ((last.kind === "steps" && last.steps.some((s) => s.state !== "done")) || (last.kind === "text" && last.streaming) || ["approval", "connect", "ask", "attach", "queue"].includes(last.kind));
	if (msg.status === "running" && !busy) body.append(el("div", { class: "thinking" }, spinner(), "Thinking…"));
	const check = team.checkOf(msg.id);
	if (check) {
		const who = team.person(check.by);
		body.append(el("div", { class: "checked-by", title: check.note }, pav(who, 20), svg("shieldCheck"), `Checked by ${who.first} · ${fmtTime(check.at)}`));
	}
	if (msg.status !== "running") body.append(messageActions(chat, msg));
	const mood = piMood(msg, busy);
	const pi = makePi({ size: 36, mood, still: chat.messages.at(-1) !== msg, seed: (Number(msg.id.slice(1)) || 0) * 977 });
	if (mood === "happy") setTimeout(() => pi.isConnected && setMood(pi, "idle"), 2600 - (Date.now() - msg.doneAt));
	return el("div", { class: "msg assistant", "data-id": msg.id }, el("div", { class: "msg-avatar has-pi", "aria-hidden": "true" }, pi), body);
}

function piMood(msg, busy) {
	if (msg.status === "stopped") return "oops";
	if (msg.blocks.some((b) => WAITS_ON_YOU.has(b.kind) && b.state === "pending")) return "wait";
	if (msg.blocks.some((b) => b.kind === "steps" && b.steps.some((st) => st.state === "retry"))) return "oops";
	if (msg.blocks.some((b) => b.kind === "verify" && b.state === "running")) return "think";
	if (msg.status === "running") return busy ? "work" : "think";
	return Date.now() - (msg.doneAt || 0) < 2600 ? "happy" : "idle";
}

function messageActions(chat, msg) {
	const fb = (kind) =>
		el("button", {
			class: `icon-btn${msg.feedback === kind ? " on" : ""}`, title: kind === "up" ? "Good answer" : "Bad answer", "aria-label": kind === "up" ? "Good answer" : "Bad answer",
			html: icon(kind === "up" ? "thumbUp" : "thumbDown"),
			onclick: () => { msg.feedback = msg.feedback === kind ? null : kind; if (msg.feedback) toast("Thanks. This helps make answers better."); refresh(chat, msg); },
		});
	return el("div", { class: "msg-actions" },
		el("button", { class: "icon-btn", title: "Copy", "aria-label": "Copy answer", html: icon("copy"), onclick: () => copyMsg(msg) }),
		el("button", { class: "icon-btn", title: "Try again", "aria-label": "Try again", html: icon("retry"), onclick: () => retry(chat, msg) }),
		fb("up"), fb("down"),
		answerTools(chat, msg),
		msg.model ? el("span", { class: "msg-model", title: `Answered by ${modelOf(msg.model).name}`, text: `${modelOf(msg.model).family} ${modelOf(msg.model).version}` }) : null);
}

function copyMsg(msg) {
	const text = msg.blocks
		.map((b) => (b.kind === "text" ? b.md.replace(/\*\*/g, "") : b.kind === "table" ? [b.cols, ...b.rows].map((r) => r.join("\t")).join("\n") : b.kind === "source" ? b.text : ""))
		.filter(Boolean)
		.join("\n\n");
	navigator.clipboard?.writeText(text).then(() => toast("Copied"), () => toast("Couldn't copy"));
}

function renderBlock(chat, msg, b) {
	switch (b.kind) {
		case "steps": return withTerms(renderSteps(chat, msg, b));
		case "text": return b.streaming ? el("div", { class: "md caret", html: md(b.md) }) : withTerms(el("div", { class: "md", html: md(b.md) }));
		case "verify": return renderVerify(b);
		case "draft": return renderDraft(b);
		case "slack": return renderSlack(chat, msg, b);
		case "sent": return el("div", { class: "sent-line" }, svg("check"), b.text, b.link ? el("a", { href: "#demo", text: b.link }) : null);
		case "table": return withTerms(renderTable(b));
		case "source": return el("div", { class: "source" }, svg("clock"), b.text);
		case "file": return fileCard(b.name, b.size, b.url ?? b.blob);
		case "note": return el("div", { class: "stopped-note", text: b.text });
		case "choices":
			if (b.used || msg !== chat.messages.filter((m) => m.role === "assistant").at(-1)) return null;
			return el("div", { class: "choices" }, b.options.map((o) => el("button", { class: "choice", onclick: () => { if (chat.running) return; b.used = true; refresh(chat, msg); sendMessage(chat, { text: o }); }, text: o })));
		case "attach":
			if (b.used) return null;
			return el("div", { class: "action-card pending" },
				el("div", { class: "ac-head" }, el("span", { class: "ac-icon" }, svg("paperclip")),
					el("div", {}, el("div", { class: "ac-title", text: "Attach a PDF" }), el("div", { class: "ac-desc", text: "pi works on a copy. Your original file is never changed." }))),
				el("div", { class: "ac-actions" },
					el("button", { class: "btn primary", onclick: () => pickFiles(b.accept, (files) => { b.used = true; refresh(chat, msg); sendMessage(chat, { text: "Here it is.", attachments: files }); }) }, svg("paperclip"), "Choose a PDF"),
					el("button", { class: "btn", onclick: () => { b.used = true; refresh(chat, msg); sendMessage(chat, { text: "Here it is.", attachments: [{ ...b.sample }] }); } }, "Use a sample PDF")));
		case "approval": return renderApproval(chat, msg, b);
		case "queue": return el("div", { class: "queue-note" }, spinner(), el("div", {}, el("strong", { text: "Lots of people are using pi right now." }), " You're next in line. This usually takes under a minute."));
		case "connect": return renderConnect(chat, msg, b);
		case "ask": return renderAsk(chat, msg, b);
		default: return null;
	}
}

function renderSteps(chat, msg, b) {
	const running = b.steps.find((s) => s.state === "running" || s.state === "retry");
	const stopped = b.steps.some((s) => s.state === "stopped");
	const tools = [...new Set(b.steps.map((s) => s.tool).filter(Boolean))];
	const names = tools.map((t) => toolMeta(t).name.replace(" & Sheets", ""));
	const n = b.steps.length;
	const summary = stopped
		? `Stopped after ${b.steps.filter((s) => s.state === "done").length} of ${n} steps`
		: `${names.length ? `Used ${joinNames(names)}` : "Worked it out"} · ${n} step${n === 1 ? "" : "s"}`;
	const head = el("button", { class: "steps-head", "aria-expanded": String(b.open), onclick: () => { b.open = !b.open; refresh(chat, msg); } },
		running ? (running.state === "retry" ? el("span", { class: "st-ic", style: "color:var(--warn)" }, svg("alert")) : spinner()) : el("span", { class: "done-ic" }, svg(stopped ? "x" : "check")),
		el("span", { class: `lbl${running?.state === "retry" ? " warn" : ""}`, text: running ? running.label : summary }),
		el("span", { class: "steps-tools" }, tools.map(badge)),
		el("span", { class: "chev" }, svg("chevron")));
	const body = el("div", { class: "steps-body" },
		b.steps.map((s) =>
			el("div", { class: `step ${s.state}` },
				el("span", { class: "st-ic" }, s.state === "running" ? spinner() : s.state === "retry" ? svg("alert") : s.state === "stopped" ? svg("x") : svg("check")),
				el("div", { class: "st-main" },
					el("div", { class: "row" }, s.tool ? badge(s.tool) : null, el("span", { text: s.label })),
					s.detail ? el("div", { class: "st-detail", text: s.detail }) : null,
					settings.advanced && s.raw ? el("code", { class: "st-raw", text: s.raw }) : null),
				el("span", { class: "st-time", text: s.ms ? fmtMs(s.ms) : "" }))));
	return el("div", { class: `steps${b.open ? " open" : ""}` }, head, body);
}

function renderTable(b, cellClass) {
	const numeric = new Set(b.num ?? []);
	return el("div", { class: "tbl-wrap" },
		el("table", { class: "tbl" },
			b.head === false ? null : el("thead", {}, el("tr", {}, b.cols.map((c, i) => el("th", { class: numeric.has(i) ? "num" : null, text: c })))),
			el("tbody", {}, b.rows.map((r, ri) =>
				el("tr", { class: b.total && ri === b.rows.length - 1 ? "total" : b.flag === ri ? "flag" : null },
					r.map((c, i) => el("td", { class: [numeric.has(i) ? "num" : "", b.head === false && i === 0 ? "k" : "", cellClass?.(i) ?? ""].join(" ").trim() || null, text: c })))))));
}

function renderApproval(chat, msg, b) {
	const last = b.cols.length - 1;
	return el("div", { class: `action-card${b.state === "pending" ? " pending" : ""}` },
		el("div", { class: "ac-head" }, el("span", { class: "ac-icon" }, svg("table")),
			el("div", {}, el("div", { class: "ac-title", text: b.title }), el("div", { class: "ac-desc", text: b.desc }))),
		el("div", { class: "ac-body" }, renderTable(b, (i) => (b.state === "cancelled" ? "" : i === last ? "new" : i === last - 1 ? "old" : ""))),
		b.state === "pending"
			? el("div", { class: "ac-actions" },
					el("button", { class: "btn primary", onclick: () => decide(chat, b, true) }, svg("check"), "Approve changes"),
					el("button", { class: "btn ghost", onclick: () => decide(chat, b, false) }, "Cancel"))
			: b.state === "approved"
				? approvedFooter(chat, b)
				: b.state === "closed"
					? el("div", { class: "ac-result no" }, svg("clock"), "No longer waiting for an answer.")
					: el("div", { class: "ac-result no" }, svg("x"), "Cancelled. Nothing was changed."));
}

function approvedFooter(chat, b) {
	if (b.undone) return el("div", { class: "ac-result no" }, svg("undo"), "Undone. It's back to how it was before.");
	if (b.undoing) return el("div", { class: "ac-result no" }, spinner(), "Undoing…");
	if (!b.applied || !b.undo) return el("div", { class: "ac-result ok" }, svg("check"), "You approved these changes");
	return el("div", { class: "ac-actions undo-row" },
		el("span", { class: "ac-result ok" }, svg("check"), "Changes made"),
		el("button", { class: "btn", onclick: () => undoApproval(chat, b) }, svg("undo"), "Undo changes"),
		el("span", { class: "undo-hint", text: "Changed your mind? You can undo for 7 days." }));
}

function undoApproval(chat, b) {
	b.undoing = true;
	refresh(chat, b.msg);
	sendMessage(chat, { text: `Undo the changes to “${b.doc}”`, agent: b.undo, undoOf: b.requestId });
}

function renderConnect(chat, msg, b) {
	const c = conn(b.tool) ?? { name: b.tool, provider: b.tool, short: String(b.tool)[0].toUpperCase(), color: "#64748b" };
	return el("div", { class: `action-card${b.state === "pending" ? " pending" : ""}` },
		el("div", { class: "ac-head" }, el("span", { class: "conn-logo", style: `background:${c.color};width:30px;height:30px;border-radius:9px;font-size:12px`, text: c.short }),
			el("div", {}, el("div", { class: "ac-title", text: `Connect ${c.name}` }),
				el("div", { class: "ac-desc", text: `pi needs your ${c.provider} sign-in ${b.why}. pi never sees your password, and it asks before changing anything.` }))),
		b.state === "pending"
			? el("div", { class: "ac-actions" },
					el("button", { class: "btn primary", onclick: () => connectAnswer(chat, b, true) }, `Sign in with ${c.provider}`),
					el("button", { class: "btn ghost", onclick: () => connectAnswer(chat, b, false) }, "Not now"))
			: b.state === "done"
				? el("div", { class: "ac-result ok" }, svg("check"), "Connected")
				: el("div", { class: "ac-result no" }, svg("x"), "Not connected"));
}

function fileCard(name, size, blob) {
	const [k, label] = fileKind(name);
	return el("div", { class: "file-card" },
		el("span", { class: `file-icon ${k}`, text: label }),
		el("div", { class: "file-meta" }, el("div", { class: "file-name", text: name }), el("div", { class: "file-sub", text: `${label} · ${fmtSize(size)}` })),
		el("button", { class: "btn", onclick: () => download(name, blob) }, svg("download"), "Download"));
}

// ---------- rendering: shell ----------
function render() {
	renderSidebar();
	renderTopbar();
	renderView();
	renderPanel();
	updateScrim();
}

function renderSidebar() {
	document.querySelectorAll("[data-nav]").forEach((b) => b.classList.toggle("active", state.view === b.dataset.nav));
	$("#nav-advanced").hidden = !settings.advanced;
	$('[data-nav="agents"]').hidden = !caps.agents || !AGENTS.length;
	$('[data-nav="connections"]').hidden = !caps.connections || !conns.length;
	$("#open-workspace").hidden = !caps.workspace;
	const needSignIn = conns.filter((c) => c.status !== "connected").length;
	const cb = $("#conn-badge");
	cb.hidden = !needSignIn;
	cb.textContent = needSignIn ? "Sign in" : "";
	cb.title = `${needSignIn} of your apps ${needSignIn === 1 ? "isn't" : "aren't"} signed in`;

	const ws = $("#open-workspace");
	ws.dataset.status = state.ws.status;
	$("#ws-status").textContent = { ready: "Ready · only you can see it", restarting: "Restarting…", restoring: "Restoring files…" }[state.ws.status];

	renderStatus();
	const q = state.search.trim().toLowerCase();
	const chats = state.chats.filter((c) => c.messages.length && (!q || c.title.toLowerCase().includes(q))).sort((a, b) => b.updated - a.updated);
	const day = (d) => Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
	const group = (c) => (day(c.updated) <= 0 ? "Today" : day(c.updated) === 1 ? "Yesterday" : day(c.updated) <= 7 ? "Previous 7 days" : "Older");
	const list = $("#chat-list");
	const nodes = [];
	let lastGroup = null;
	for (const c of chats) {
		const g = group(c);
		if (g !== lastGroup) nodes.push(el("div", { class: "sb-group", text: g }));
		lastGroup = g;
		nodes.push(el("button", { class: `sb-chat${state.view === "chat" && c.id === state.currentId ? " active" : ""}`, onclick: () => openChat(c.id) },
			el("span", { class: "t", text: c.title }),
			needsYou(c) ? el("span", { class: "dot-need", title: "Needs you" }) : c.running ? el("span", { class: "dot-run", title: "Working" }) : null));
	}
	if (!chats.length) nodes.push(el("div", { class: "sb-empty", text: q ? "No chats match." : "Your chats will show here." }));
	fill(list, ...nodes);
}

const WAITS_ON_YOU = new Set(["approval", "connect", "ask"]);
const needsYou = (c) => c.messages.some((m) => m.blocks?.some((b) => WAITS_ON_YOU.has(b.kind) && b.state === "pending"));
function renderStatus() {
	const waiting = state.chats.filter(needsYou);
	const working = state.chats.filter((c) => c.running && !needsYou(c)).length;
	fill($("#sb-status"),
		el("button", { class: `st-pill${waiting.length ? " need" : ""}`, disabled: !waiting.length, title: waiting.length ? `Open “${waiting[0].title}”` : "Nothing is waiting on you", onclick: () => waiting[0] && openChat(waiting[0].id) },
			el("span", { class: "st-dot" }), `${waiting.length} need${waiting.length === 1 ? "s" : ""} you`),
		el("span", { class: `st-pill${working ? " run" : ""}` }, el("span", { class: "st-dot" }), `${working} working`));
	refreshLobby();
}

/** Keeps the home page's status line and recent chats current while pi works, without re-rendering the composer. */
function refreshLobby() {
	if (state.view !== "home") return;
	const line = $(".pi-line");
	if (line && !line.querySelector(".pi-say")) fill(line, piStatus(false));
	$(".recent-sec")?.replaceWith(recentChats());
}

function setRail(on) {
	settings.rail = on;
	app.classList.toggle("rail", on);
	const b = $("#sb-collapse");
	b.setAttribute("aria-label", on ? "Expand sidebar" : "Collapse sidebar");
	b.title = `${on ? "Expand" : "Collapse"} sidebar (⌘B)`;
}
const toggleRail = () => { setRail(!settings.rail); saveSettings(); };

let bottomObserver = null;
function keepClearOfComposer(scroll, bottom) {
	bottomObserver?.disconnect();
	const pad = () => (scroll.style.paddingBottom = `${bottom.offsetHeight + 16}px`);
	pad();
	bottomObserver = new ResizeObserver(pad);
	bottomObserver.observe(bottom);
}

function renderTopbar() {
	const chat = currentChat();
	const title = state.view === "chat" && chat ? chat.title : state.view === "person" ? team.person(state.personId)?.name ?? "" : state.view === "activity" ? "Activity" : "";
	$("#topbar-title").textContent = title;
	const unread = notifier.unread();
	document.title = `${unread ? `(${unread}) ` : ""}${title ? `${title} · pi` : org.name ? `pi · ${org.name}` : "pi"}`;
	const bellN = $("#bell-n");
	bellN.hidden = !unread;
	bellN.textContent = unread > 9 ? "9+" : String(unread);
	$("#bell").setAttribute("aria-label", unread ? `Notifications, ${unread} new` : "Notifications");
	const chatView = state.view === "chat" && !!chat;
	const viewers = chatView ? team.viewersOf(chat.id) : [];
	const vw = $("#viewers");
	vw.hidden = !viewers.length;
	fill(vw, viewers.map((p) => pav(p, 26, `${p.name}: ${p.presence === "viewing" ? "viewing now" : PRESENCE[p.presence]}`)));
	$("#share-btn").hidden = !chatView || !caps.team;
	const toggle = $("#panel-toggle");
	toggle.hidden = state.view !== "chat";
	toggle.classList.toggle("on", state.panelOpen);
	toggle.setAttribute("aria-label", state.panelOpen ? "Hide progress and files" : "Show progress and files");
	toggle.title = toggle.getAttribute("aria-label");
}

function renderView() {
	active = { list: null, scroll: null, composer: null };
	if (state.view === "chat" && currentChat()) return renderChatView(currentChat());
	if (state.view === "agents") return renderAgents();
	if (state.view === "connections") return renderConnections();
	if (state.view === "advanced" && settings.advanced) return renderAdvanced();
	if (state.view === "activity") return renderActivity();
	if (state.view === "person" && team.person(state.personId)) return renderPerson();
	state.view = "home";
	renderHome();
}

function renderHome() {
	const hour = new Date().getHours();
	const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
	const comp = composer({ draft: state.homeDraft, big: true, placeholder: "Ask pi anything…", onSend: startChat });
	active.composer = comp;
	const quick = HOME_CARDS.map((id) => AGENTS.find((a) => a.id === id)).filter(Boolean).map((a) =>
		el("button", { class: "card qs", title: a.desc, onclick: () => { useAgent(a); comp.refresh(); comp.focus(true); } }, svg(a.icon), el("span", { class: "card-title", text: a.name })));
	fill(viewEl,
		el("div", { class: "home lobby" },
			el("div", { class: "home-inner" },
				piCard(comp, quick, me?.first ? `${hello}, ${me.first}` : hello),
				aroundNow(),
				recentChats(),
				routinesList(),
				el("div", { class: "home-links" },
					caps.agents && AGENTS.length ? el("button", { class: "link-btn", onclick: () => go("agents") }, "Browse all agents & skills", svg("chevronRight")) : null,
					caps.connections && conns.length ? el("div", { class: "conn-row" }, "Your apps:", conns.map(connPill)) : null))));
	if (!isPhone()) comp.focus();
}

function piStatus(asleep) {
	const waiting = state.chats.filter(needsYou).length;
	const working = state.chats.filter((c) => c.running && !needsYou(c)).length;
	const m = currentModel();
	const [kind, text] = waiting ? ["need", `${waiting} chat${waiting === 1 ? " needs" : "s need"} your OK`] : working ? ["run", `Working on ${working} task${working === 1 ? "" : "s"}`] : asleep ? ["nap", "Napping"] : ["ok", ""];
	if (kind === "ok") return el("span", { class: "pi-status ok" });
	return el("span", { class: `pi-status ${kind}` }, el("i"), text, el("span", { class: "pi-model", text: ` · ${m.family} ${m.version}` }));
}

function piCard(comp, quick, greeting) {
	const pi = makePi({ size: 44, mood: "wave", label: "pi, your assistant" });
	const line = el("div", { class: "pi-line", role: "status", "aria-live": "polite" });
	let n = 0;
	let asleep = false;
	let moodTimer = setTimeout(() => setMood(pi, "idle"), 2200);
	let sayTimer = null;
	let napTimer = null;
	const showStatus = () => fill(line, piStatus(asleep));
	const talk = (text, mood = "happy", ms = 2400) => {
		fill(line, el("span", { class: "pi-say", text }));
		setMood(pi, mood);
		clearTimeout(moodTimer);
		clearTimeout(sayTimer);
		moodTimer = setTimeout(() => setMood(pi, "idle"), ms);
		sayTimer = setTimeout(showStatus, ms + 400);
	};
	const nap = () => {
		clearTimeout(napTimer);
		napTimer = setTimeout(() => { if (pi.isConnected) { setMood(pi, "sleep"); asleep = true; showStatus(); } }, 45000);
	};
	const stopFollow = followCursor(pi);
	const wake = () => {
		if (!pi.isConnected) return stop();
		if (asleep) { asleep = false; setMood(pi, "idle"); showStatus(); }
		nap();
	};
	function stop() {
		stopFollow();
		removeEventListener("pointermove", wake);
		removeEventListener("keydown", wake);
		clearTimeout(napTimer);
		clearTimeout(moodTimer);
		clearTimeout(sayTimer);
	}
	addEventListener("pointermove", wake, { passive: true });
	addEventListener("keydown", wake);
	nap();
	showStatus();
	return el("section", { class: "pi-card", "aria-label": "pi" },
		el("div", { class: "hello" },
			el("button", { class: "pi-hero-btn", type: "button", title: "Say hi to pi", "aria-label": "Say hi to pi", onclick: () => { boop(pi); talk(PI_LINES[n++ % PI_LINES.length]); nap(); } }, pi),
			el("h1", { text: greeting })),
		comp.root,
		el("div", { class: "qs-row" }, quick),
		line);
}

function useAgent(a) {
	state.homeDraft.agent = a.id;
	state.homeDraft.text = a.example;
}

async function startChat(payload) {
	let created;
	try { created = await backend.sessions.create(); } catch (e) { return toast(`Couldn't start a chat: ${e.message}`); }
	const chat = newChat({ id: created.id, title: "New chat", created: Date.now(), updated: Date.now() });
	state.chats.unshift(chat);
	follow(chat);
	state.homeDraft = newDraft();
	state.view = "chat";
	state.currentId = chat.id;
	render();
	sendMessage(chat, payload);
}

function openChat(id) {
	state.view = "chat";
	state.currentId = id;
	closeSidebar();
	render();
}

function go(view) {
	state.view = view;
	if (view !== "chat") state.currentId = null;
	closeSidebar();
	render();
	$("#main").scrollTop = 0;
}

function renderChatView(chat) {
	const list = el("div", { class: "messages", role: "log", "aria-label": "Conversation" }, chat.messages.map((m) => renderMessage(chat, m)));
	const scroll = el("div", { class: "chat-scroll" }, list);
	const comp = composer({ draft: chat.draft, placeholder: "Reply to pi…", chat, onSend: (p) => sendMessage(chat, p) });
	const bottom = el("div", { class: "chat-bottom" }, el("div", { class: "chat-bottom-inner" }, comp.root,
		el("div", { class: "disclaimer", text: `${backend.kind === "mock" ? "Demo with sample data. " : ""}pi can make mistakes, so check important numbers.` })));
	fill(viewEl, el("div", { class: "chat" }, scroll, bottom));
	keepClearOfComposer(scroll, bottom);
	active = { list, scroll, composer: comp };
	requestAnimationFrame(() => (scroll.scrollTop = scroll.scrollHeight));
	if (!isPhone()) comp.focus();
}

function renderPanel() {
	const chat = currentChat();
	const show = state.view === "chat" && chat && state.panelOpen;
	panelEl.hidden = !show;
	updateScrim();
	if (!show) return;
	const viewers = team.viewersOf(chat.id);
	if (!caps.team) state.panelTab = "chat";
	fill($("#panel-tabs"), [["chat", "This chat"], ...(caps.team ? [["team", viewers.length ? `Team · ${viewers.length}` : "Team"]] : [])].map(([id, label]) =>
		el("button", { class: `ptab${state.panelTab === id ? " on" : ""}`, role: "tab", "aria-selected": String(state.panelTab === id), onclick: () => { state.panelTab = id; keepFocus(renderPanel); } }, label)));
	if (state.panelTab === "team") return renderTeamPanel(chat, viewers);
	const planIcon = (s) =>
		s === "done" ? el("span", { class: "full" }, svg("check")) : s === "running" ? spinner() : s === "stopped" ? el("span", { class: "ring", style: "border-style:dashed" }) : el("span", { class: "ring" });
	const ins = chat.files.filter((f) => f.dir === "in");
	const outs = chat.files.filter((f) => f.dir === "out");
	const fileRow = (f, canDownload) => {
		const [k, label] = fileKind(f.name);
		return el("div", { class: "pn-file" }, el("span", { class: `file-icon ${k}`, text: label }),
			el("div", { class: "file-meta" }, el("div", { class: "file-name", text: f.name, title: f.name }), el("div", { class: "file-sub", text: fmtSize(f.size) })),
			canDownload ? el("button", { class: "icon-btn", title: `Download ${f.name}`, "aria-label": `Download ${f.name}`, html: icon("download"), onclick: () => download(f.name, f.url ?? f.blob ?? f.file) }) : null);
	};
	fill(panelBody, 
		el("section", { class: "pn-sec" }, el("div", { class: "pn-title", text: "Progress" }),
			chat.plan
				? chat.plan.map((p, i) => el("div", { class: `plan-item ${chat.planState[i]}` }, el("span", { class: "pi-ic" }, planIcon(chat.planState[i])), el("span", { class: "pi-t", text: p })))
				: el("div", { class: "pn-empty", text: "When pi works on a task, its plan and progress show here." })),
		el("section", { class: "pn-sec" }, el("div", { class: "pn-title", text: "Files" }),
			!ins.length && !outs.length ? el("div", { class: "pn-empty", text: "Files you attach and files pi makes show here." }) : null,
			outs.length ? [el("div", { class: "pn-label", text: "Made by pi" }), outs.map((f) => fileRow(f, true))] : null,
			ins.length ? [el("div", { class: "pn-label", text: "You added" }), ins.map((f) => fileRow(f, !!f.file))] : null),
		el("section", { class: "pn-sec" }, el("div", { class: "pn-title", text: "Tools used" }),
			chat.tools.size
				? el("div", { class: "pn-tools" }, [...chat.tools].map((t) => el("span", { class: "pn-tool" }, badge(t), toolMeta(t).name)))
				: el("div", { class: "pn-empty", text: "No company tools used yet." })),
	);
}

function updateScrim() {
	const sb = app.classList.contains("sb-open");
	const panelOverlay = isNarrow() && !panelEl.hidden;
	scrim.hidden = !(sb || panelOverlay);
}
function closeSidebar() {
	app.classList.remove("sb-open");
	updateScrim();
}

// ---------- pages ----------
function renderAgents() {
	const grid = el("div", { class: "agent-grid" });
	const filters = el("div", { class: "filters" });
	const isDocs = (a) => a.uses.some((u) => u === "files" || conn(u));
	const toolsList = [["all", "All"], ["data", "Clients & trades"], ["docs", "Docs & files"]];
	const matches = (a) => state.agentFilter === "all" || (state.agentFilter === "docs" ? isDocs(a) : a.uses.some((u) => u !== "files" && !conn(u)));
	const draw = () => {
		fill(filters, ...toolsList.map(([id, name]) => el("button", { class: `filter${state.agentFilter === id ? " on" : ""}`, "aria-pressed": String(state.agentFilter === id), onclick: () => { state.agentFilter = id; draw(); }, text: name })));
		const q = state.agentSearch.trim().toLowerCase();
		const list = AGENTS.filter((a) => matches(a) && (!q || `${a.name} ${a.desc}`.toLowerCase().includes(q)));
		fill(grid, 
			...list.map((a) =>
				el("div", { class: "agent-card" },
					el("div", { class: "ag-top" }, el("span", { class: "card-icon" }, svg(a.icon)),
						el("div", {}, el("div", { class: "ag-name", text: a.name }), el("div", { class: "ag-kind", text: a.kind }))),
					el("div", { class: "ag-desc", text: a.desc }),
					el("div", { class: "ag-example", text: `“${a.example}”` }),
					el("div", { class: "ag-foot" },
						el("span", { class: "uses" }, a.uses.filter(conn).map((id) => [badge(id), `Needs your ${conn(id).provider} sign-in`])),
						el("button", { class: "btn primary", onclick: () => { state.homeDraft = newDraft(); useAgent(a); go("home"); active.composer?.focus(true); } }, "Start")))),
			list.length ? null : el("div", { class: "pn-empty", text: "Nothing matches. Try another word." }),
		);
	};
	const search = el("input", { type: "search", placeholder: "Search agents & skills", "aria-label": "Search agents and skills", value: state.agentSearch,
		oninput: (e) => { state.agentSearch = e.target.value; draw(); } });
	fill(viewEl, 
		el("div", { class: "page" }, el("div", { class: "page-inner" },
			el("h1", { text: "Agents & skills" }),
			el("p", { class: "sub", text: "Ready-made helpers for common tasks. Pick one to start a chat. Agents work through several steps and tools; skills do one job well." }),
			el("div", { class: "page-tools" }, el("label", { class: "search-box" }, svg("search"), search), filters),
			grid)));
	draw();
}

function connCard(c) {
	const on = c.status === "connected";
	const set = (status, msg) => { c.status = status; c.checked = on ? null : "just now"; toast(msg); render(); };
	return el("div", { class: "conn-card" },
		el("div", { class: "conn-top" }, el("span", { class: "conn-logo", style: `background:${c.color}`, text: c.short }),
			el("div", {}, el("div", { class: "conn-name", text: c.name }), el("div", { class: "conn-what", text: c.what }))),
		el("span", { class: `status ${c.status}` }, el("span", { class: "st" }), on ? "Signed in as you" : "Not signed in"),
		el("div", { class: "pn-label", text: "What pi can do" }),
		el("ul", { class: "conn-can" }, c.can.map((x) => el("li", {}, svg("check"), x))),
		el("div", { class: "conn-foot" },
			el("span", { class: "conn-access" }, svg("lock"), c.access),
			on
				? el("button", { class: "btn ghost", style: "height:30px;padding:0 12px;font-size:13px", onclick: () => set("signin", `Signed out of ${c.provider}`) }, "Sign out")
				: el("button", { class: "btn primary", style: "height:30px;padding:0 12px;font-size:13px", onclick: () => set("connected", `${c.name} connected`) }, `Sign in with ${c.provider}`)));
}

function renderConnections() {
	fill(viewEl,
		el("div", { class: "page" }, el("div", { class: "page-inner" },
			el("h1", { text: "Connections" }),
			el("p", { class: "sub", text: "Sign in to your own accounts so pi can open, edit and save your documents. pi acts as you and shows you every change before making it." }),
			el("div", { class: "notice" }, svg("lock"), el("div", {}, el("strong", { text: "pi never sees your passwords. " }), "Company data (clients, trades, balances) is already built in, so there's nothing to connect for that: just ask.")),
			el("div", { class: "conn-grid" }, conns.map(connCard)))));
}

function renderAdvanced() {
	const items = [
		["terminal", "Terminals", "A command line on the computer pi runs on."],
		["grid", "Canvas", "Many chats side by side on one big board."],
		["sparkle", "Model & thinking level", "Choose the exact AI model and how long it thinks."],
		["list", "Session details", "Which chat started which, and what each is doing."],
		["external", "Take over / Release", "Move control of a chat between your devices."],
	];
	fill(viewEl, 
		el("div", { class: "page" }, el("div", { class: "page-inner" },
			el("h1", { text: "Advanced" }),
			el("p", { class: "sub", text: "Things the simple layout hides. They're all still in the full pi-web." }),
			el("div", { class: "adv-list" },
				items.map(([ic, t, d]) =>
					el("div", { class: "adv-item" }, el("span", { class: "card-icon" }, svg(ic)), el("div", { style: "flex:1" }, el("div", { class: "t", text: t }), el("div", { class: "d", text: d })),
						el("button", { class: "btn", onclick: () => toast("Demo: this would switch to the full pi-web layout") }, "Open")))))));
}

// ---------- people: lobby rows, direct messages, the side chat on a shared chat ----------
const PRESENCE = { "with-pi": "With pi", online: "Online", away: "Away", viewing: "Viewing your chat" };
/** You, as the team panel draws you: your initials and color once signed in, a neutral avatar before. */
const meCard = () => ({ initials: me?.initials || "", color: me?.color ?? "#6b7280", presence: "online", first: "You", name: me?.fullName || "You" });
const pav = (p, size = 32, title = null) =>
	el("span", { class: `pav p-${p.presence}`, style: `--pc:${p.color};--ps:${size}px`, title: title ?? `${p.name ?? p.first}: ${PRESENCE[p.presence] ?? ""}`, "aria-hidden": title ? null : "true" }, p.initials, el("i", { class: "pres" }));

function aroundNow() {
	if (!team.people().length) return null;
	return el("section", { class: "lobby-sec" },
		el("h2", { text: "Around now" }),
		el("div", { class: "people-row" }, team.people().map((p) =>
			el("button", { class: "person-chip", title: `Message ${p.name}`, onclick: () => openPerson(p.id) },
				pav(p, 48), el("span", { class: "pc-name", text: p.first }), el("span", { class: `pc-status ${p.presence}`, text: PRESENCE[p.presence] })))));
}

const chatIcon = (c) => {
	const agent = AGENTS.find((a) => a.id === c.messages.find((m) => m.role === "user")?.agent);
	if (agent) return agent.icon;
	return /balance|hold/i.test(c.title) ? "wallet" : /owe/i.test(c.title) ? "scale" : /sheet|excel|fees/i.test(c.title) ? "table" : /pdf|nda|agreement/i.test(c.title) ? "fileText" : "chat";
};
function chatPreview(c) {
	if (needsYou(c)) return "Waiting for your OK";
	if (c.running) return "pi is working on it…";
	const last = c.messages.filter((m) => m.role === "assistant").at(-1);
	const text = last?.blocks.filter((b) => b.kind === "text").at(-1)?.md ?? "";
	const plain = text.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
	return plain.length > 96 ? `${plain.slice(0, 94)}…` : plain || "Open the chat";
}

function recentRow({ lead, title, preview, at, need = false, onClick }) {
	return el("button", { class: `recent-row${need ? " need" : ""}`, onclick: onClick },
		lead,
		el("span", { class: "rr-text" }, el("span", { class: "rr-title", text: title }), el("span", { class: "rr-prev", text: preview })),
		el("span", { class: "rr-when", text: fmtWhen(at) }),
		need ? el("span", { class: "dot-need", title: "Needs you" }) : null,
		svg("chevronRight"));
}

function recentChats() {
	const piRows = state.chats.filter((c) => c.messages.length).map((c) => ({
		at: +new Date(c.updated),
		node: () => recentRow({ lead: el("span", { class: "rr-icon" }, svg(chatIcon(c))), title: c.title, preview: chatPreview(c), at: c.updated, need: needsYou(c), onClick: () => openChat(c.id) }),
	}));
	const dmRows = team.directThreads().map(({ person, messages }) => {
		const last = messages.at(-1);
		return { at: last.at, node: () => recentRow({ lead: pav(person, 40), title: person.name, preview: `${last.from === "me" ? "You: " : ""}${last.text}`, at: last.at, onClick: () => openPerson(person.id) }) };
	});
	const rows = [...piRows, ...dmRows].sort((a, b) => b.at - a.at).slice(0, 6);
	return el("section", { class: "lobby-sec recent-sec" },
		el("h2", { text: "Recent chats" }),
		rows.length ? el("div", { class: "recent" }, rows.map((r) => r.node())) : el("div", { class: "sb-empty", text: "Your chats will show here." }));
}

function routinesList() {
	if (!state.routines.length) return null;
	return el("section", { class: "lobby-sec" },
		el("h2", {}, "Today's routines", el("span", { class: "sec-hint", text: "pi runs these on the server, even when you're away" })),
		el("div", { class: "recent" }, state.routines.map((r) =>
			el("div", { class: "recent-row routine" },
				el("span", { class: `rr-icon ${r.status}` }, svg(r.status === "done" ? "check" : "clock")),
				el("span", { class: "rr-text" }, el("span", { class: "rr-title", text: r.title }),
					el("span", { class: "rr-prev" }, r.status === "done" ? ["Done · ", el("button", { class: "link-btn inline", onclick: (e) => showRoutine(e.currentTarget, r), text: "View results" })] : "Scheduled")),
				el("span", { class: "rr-when", text: r.when }),
				el("button", { class: `icon-btn${r.notify ? " on" : ""}`, title: r.notify ? "pi pings you when it's done" : "No ping for this one", "aria-label": `${r.title}: ${r.notify ? "pings on" : "pings off"}`, "aria-pressed": String(r.notify),
					onclick: () => { r.notify = !r.notify; toast(r.notify ? `pi will ping you when “${r.title}” is done` : `No more pings for “${r.title}”`); renderView(); } }, svg(r.notify ? "bell" : "bellOff"))))));
}

function showRoutine(anchor, r) {
	popover(anchor, el("div", { class: "pop-note" },
		el("div", { class: "pn-t", text: r.title }), el("p", { text: r.result }),
		el("button", { class: "btn primary", onclick: () => { closePopover(); startChat({ text: `Tell me more about: ${r.result}`, attachments: [], agent: null }); } }, "Ask pi about it")));
}

function openPerson(id) {
	state.view = "person";
	state.personId = id;
	state.currentId = null;
	closeSidebar();
	render();
}

/** A one-line message box that keeps its text across re-renders. */
function draftBox(key, placeholder, onSend) {
	const box = el("textarea", { rows: "1", placeholder, "aria-label": placeholder, "data-draft": key });
	box.value = state.drafts[key] ?? "";
	const send = () => {
		const text = box.value.trim();
		if (!text) return;
		state.drafts[key] = "";
		box.value = "";
		onSend(text);
	};
	box.addEventListener("input", () => (state.drafts[key] = box.value));
	box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
	return { box, send };
}

function threadMsg(m) {
	if (m.from === "system") return el("div", { class: "tm system", text: m.text });
	const mine = m.from === "me";
	const p = mine ? meCard() : team.person(m.from);
	return el("div", { class: `tm ${mine ? "me" : "them"}` },
		mine ? null : pav(p, 26),
		el("div", { class: "tm-body" }, mine ? null : el("div", { class: "tm-name", text: p.first }), el("div", { class: "tm-text", text: m.text }), el("div", { class: "tm-time", text: fmtStamp(m.at) })));
}

function renderPerson() {
	const p = team.person(state.personId);
	const { box, send } = draftBox(`dm:${p.id}`, `Message ${p.first}…`, (text) => team.sendDirect(p.id, text));
	const scroll = el("div", { class: "chat-scroll" },
		el("div", { class: "messages dm-messages" },
			el("div", { class: "dm-head" }, pav(p, 64),
				el("h2", { text: p.name }), el("div", { class: "dm-role", text: `${p.role} · ${PRESENCE[p.presence]}` }),
				el("button", { class: "btn", onclick: (e) => shareWithPicker(e.currentTarget, p) }, svg("share"), "Share a pi chat")),
			team.thread(`dm:${p.id}`).map(threadMsg)));
	const bottom = el("div", { class: "chat-bottom" }, el("div", { class: "chat-bottom-inner" },
		el("div", { class: "composer dm-composer" }, box, el("button", { class: "send", "aria-label": "Send", onclick: send }, svg("send")))));
	fill(viewEl, el("div", { class: "chat dm" }, scroll, bottom));
	keepClearOfComposer(scroll, bottom);
	requestAnimationFrame(() => (scroll.scrollTop = scroll.scrollHeight));
	if (!isPhone() && !document.activeElement?.dataset?.draft) box.focus();
}

function shareWithPicker(anchor, p) {
	const chats = state.chats.filter((c) => c.messages.length).sort((a, b) => b.updated - a.updated).slice(0, 6);
	popover(anchor, menuList(chats.map((c) => ({
		icon: chatIcon(c), title: c.title, desc: fmtWhen(c.updated),
		onClick: () => { team.share(c.id, p.id, { note: `Hi ${p.first}, can you take a look at this?` }); state.panelOpen = true; state.panelTab = "team"; openChat(c.id); },
	}))), { cls: "share-pop" });
}

function renderTeamPanel(chat, viewers) {
	const msgs = team.thread(`chat:${chat.id}`);
	if (!viewers.length && !msgs.length) {
		return fill(panelBody, el("section", { class: "pn-sec team-empty" },
			makePi({ size: 60, mood: "idle", still: true }),
			el("p", { text: "Want a second pair of eyes? Share this chat with a teammate. You'll both see pi's answers and can talk about them here." }),
			el("button", { class: "btn primary", onclick: () => openShare(chat) }, svg("users"), "Share this chat")));
	}
	const { box, send } = draftBox(`chat:${chat.id}`, viewers.length === 1 ? `Message ${viewers[0].first}…` : "Message the team…", (text) => team.sendInChat(chat.id, text));
	const list = el("div", { class: "tm-list" }, msgs.map(threadMsg));
	fill(panelBody,
		el("section", { class: "pn-sec" },
			el("div", { class: "pn-title", text: "Who can see this chat" }),
			el("div", { class: "who" },
				el("div", { class: "who-row" }, pav(meCard(), 26), el("span", { class: "who-n", text: "You" }), el("span", { class: "who-s", text: "Owner" })),
				viewers.map((p) => el("div", { class: "who-row" }, pav(p, 26), el("span", { class: "who-n", text: p.name }), el("span", { class: `who-s ${p.presence}`, text: p.presence === "viewing" ? "Viewing now" : PRESENCE[p.presence] })))),
			el("button", { class: "link-btn", onclick: () => openShare(chat) }, svg("plus"), "Add someone")),
		el("section", { class: "pn-sec team-thread" }, list,
			el("div", { class: "tm-compose" }, box, el("button", { class: "send", "aria-label": "Send to the team", onclick: send }, svg("send")))),
		el("div", { class: "pn-note", text: "Teammates can read this chat and talk with you here. They can't run pi in your workspace or change anything." }));
	requestAnimationFrame(() => (list.scrollTop = list.scrollHeight));
}

/** Who to ask about an answer, by the systems it used. */
function suggestPerson(msg) {
	const tools = msg?.blocks.filter((b) => b.kind === "steps").flatMap((b) => b.steps.map((st) => st.tool)).filter(Boolean) ?? [];
	return team.suggest(tools)?.id ?? null;
}

function openShare(chat, { ask = false, msg = null } = {}) {
	const answer = msg ?? chat.messages.filter((m) => m.role === "assistant" && m.status === "done").at(-1) ?? null;
	const suggested = ask ? suggestPerson(answer) : null;
	let chosen = suggested;
	let askIt = ask;
	const shareBtn = el("button", { class: "btn primary", disabled: !chosen,
		onclick: () => {
			closeModal();
			team.share(chat.id, chosen, { ask: askIt, answerId: askIt ? answer?.id : null, note: askIt ? "Can you double-check pi's answer here?" : "" });
			state.panelOpen = true;
			state.panelTab = "team";
			render();
			toast(`Shared with ${team.person(chosen).first}`);
		} }, svg("share"), ask ? "Ask" : "Share");
	const list = el("div", { class: "share-list", role: "radiogroup", "aria-label": "Teammates" });
	const draw = () => fill(list, team.people().map((p) =>
		el("button", { class: `share-row${chosen === p.id ? " on" : ""}`, role: "radio", "aria-checked": String(chosen === p.id), onclick: () => { chosen = p.id; shareBtn.disabled = false; draw(); } },
			pav(p, 36),
			el("span", { class: "sr-text" }, el("span", { class: "sr-name" }, p.name, p.id === suggested ? el("span", { class: "mi-tag", text: "Suggested" }) : null), el("span", { class: "sr-role", text: `${p.role} · ${PRESENCE[p.presence]}` })),
			chosen === p.id ? svg("check") : null)));
	draw();
	fill(modalEl, el("div", { class: "modal share-modal", role: "dialog", "aria-modal": "true", "aria-label": ask ? "Ask a person" : "Share this chat" },
		el("div", { class: "modal-head" }, el("h2", { text: ask ? "Ask a person" : "Share this chat" }), el("button", { class: "icon-btn", "aria-label": "Close", html: icon("x"), onclick: closeModal })),
		el("p", { class: "confirm-body", text: ask ? "Pick someone to look at this with you. They see pi's answers, and you can talk in the side panel." : "Pick a teammate. They can read this chat and talk with you about it in the side panel." }),
		list,
		el("label", { class: "share-ask" }, el("input", { type: "checkbox", checked: askIt || null, onchange: (e) => (askIt = e.target.checked) }), answer ? "Ask them to double-check pi's last answer" : "Ask them to take a look"),
		el("div", { class: "notice" }, svg("lock"), el("div", {}, el("strong", { text: "Read-only. " }), "They can't run pi in your workspace, see your other chats, or change anything.")),
		el("div", { class: "confirm-actions" }, el("button", { class: "btn ghost", onclick: closeModal }, "Cancel"), shareBtn)));
	modalEl.hidden = false;
}

// ---------- answer tools: send it somewhere, double-check, ask a person ----------
function answerTools(chat, msg) {
	if (msg.status !== "done" || !msg.blocks.some((b) => b.kind === "text" || b.kind === "table")) return null;
	const checked = msg.blocks.some((b) => b.kind === "verify");
	return el("span", { class: "answer-tools" },
		el("button", { class: "act-pill", "aria-haspopup": "menu", title: "Copy, download, email or post this answer", onclick: (e) => openSend(e.currentTarget, chat, msg) }, svg("share"), "Send"),
		caps.verify ? el("button", { class: "act-pill", disabled: checked, title: "pi checks the answer against a second source", onclick: () => doubleCheck(chat, msg) }, svg("shieldCheck"), checked ? "Double-checked" : "Double-check") : null,
		caps.team && team.people().length ? el("button", { class: "act-pill", title: "Get a teammate to look at this with you", onclick: () => openShare(chat, { ask: true, msg }) }, svg("users"), "Ask a person") : null);
}

const tableOf = (msg) => msg.blocks.find((b) => b.kind === "table") ?? null;
const firstText = (msg) => (msg.blocks.find((b) => b.kind === "text")?.md ?? "").replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
const csvCell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

function openSend(anchor, chat, msg) {
	const table = tableOf(msg);
	const google = conn("google")?.status === "connected";
	const mailApp = google ? "Gmail" : conn("microsoft")?.status === "connected" ? "Outlook" : null;
	const slack = conn("slack")?.status === "connected";
	const fileName = `${chat.title}.csv`;
	popover(anchor, menuList([
		table && { icon: "copy", title: "Copy as a table", desc: "Paste straight into Sheets or Excel",
			onClick: () => navigator.clipboard.writeText([table.cols, ...table.rows].map((r) => r.join("\t")).join("\n")).then(() => toast("Copied. Paste it into a sheet."), () => toast("Couldn't copy here. Try Download instead.")) },
		table && { icon: "download", title: "Download for Excel", desc: `${fileName}, opens in Excel or Sheets`,
			onClick: () => download(fileName, new Blob([[table.cols, ...table.rows].map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" })) },
		conn("google") && { icon: "folder", title: "Save to Google Drive", desc: google ? `Saves ${table ? fileName : "this answer"} in your Drive` : "Sign in to Google first",
			onClick: () => {
				if (!google) return go("connections");
				const name = table ? fileName : `${chat.title}.txt`;
				backend.connections.act("google", "save", { name, sessionId: chat.id, messageId: msg.id })
					.then(() => addBlock(chat, msg, { kind: "sent", text: `Saved “${name}” to your Drive.`, link: "Open in Drive", at: Date.now() }), (e) => toast(`Couldn't save: ${e.message}`));
			} },
		(conn("google") || conn("microsoft")) && { icon: "mail", title: "Draft an email", desc: mailApp ? `A draft in your ${mailApp}. pi never sends it by itself` : "Sign in to Google or Microsoft first",
			onClick: () => (mailApp ? addBlock(chat, msg, { kind: "draft", app: mailApp, subject: chat.title, body: draftBody(msg), attach: table ? fileName : null, at: Date.now() }) : go("connections")) },
		conn("slack") && { icon: "hash", title: "Post to Slack", desc: slack ? "Pick a channel. pi asks before posting" : "Sign in to Slack first",
			onClick: () => (slack ? addBlock(chat, msg, { kind: "slack", state: "pending", channel: conn("slack")?.channels?.[0] ?? "", text: `${firstText(msg).split(/(?<=\.)\s/)[0]} (from pi)`, at: Date.now() }) : go("connections")) },
	]), { cls: "send-pop" });
}

function addBlock(chat, msg, block) {
	msg.blocks.push(block);
	refresh(chat, msg);
}

const draftBody = (msg) => `Hi,\n\n${firstText(msg).trim()}${tableOf(msg) ? "\n\nThe full table is attached." : ""}\n\nThanks,${me?.first ? `\n${me.first}` : ""}`;

function renderDraft(b) {
	return el("div", { class: "out-card" },
		el("div", { class: "oc-head" }, el("span", { class: "oc-ic" }, svg("mail")), el("div", {}, el("div", { class: "oc-t", text: `Email draft in your ${b.app}` }), el("div", { class: "oc-d", text: "Saved as a draft. Nothing was sent." }))),
		el("div", { class: "oc-mail" },
			el("div", { class: "oc-row" }, el("span", { text: "To" }), el("span", { class: "muted", text: "You choose, in " + b.app })),
			el("div", { class: "oc-row" }, el("span", { text: "Subject" }), el("span", { text: b.subject })),
			b.attach ? el("div", { class: "oc-row" }, el("span", { text: "Attached" }), el("span", { text: b.attach })) : null,
			el("pre", { class: "oc-body", text: b.body })),
		el("div", { class: "ac-actions" },
			el("button", { class: "btn primary", onclick: () => toast(`Demo: this would open the draft in ${b.app}`) }, svg("external"), `Open in ${b.app}`),
			el("button", { class: "btn ghost", onclick: () => navigator.clipboard.writeText(b.body).then(() => toast("Copied the email text"), () => toast("Couldn't copy here")) }, svg("copy"), "Copy text")));
}

function renderSlack(chat, msg, b) {
	if (b.state === "posted") return el("div", { class: "sent-line" }, svg("check"), `Posted to ${b.channel} at ${fmtTime(b.postedAt)}.`, el("a", { href: "#demo", text: "Open in Slack" }));
	if (b.state === "cancelled") return el("div", { class: "sent-line no" }, svg("x"), "Not posted.");
	const channels = conn("slack")?.channels ?? [];
	const channel = channels.length
		? el("select", { class: "select", "aria-label": "Slack channel", onchange: (e) => (b.channel = e.target.value) },
				channels.map((c) => el("option", { value: c, selected: c === b.channel || null, text: c })))
		: el("input", { class: "select", "aria-label": "Slack channel", placeholder: "#channel", value: b.channel, oninput: (e) => (b.channel = e.target.value) });
	return el("div", { class: "out-card action-card pending" },
		el("div", { class: "oc-head" }, el("span", { class: "oc-ic slack" }, svg("hash")), el("div", {}, el("div", { class: "oc-t", text: "Post this to Slack?" }), el("div", { class: "oc-d", text: "Nothing is posted until you say so." }))),
		el("div", { class: "oc-mail" }, el("div", { class: "oc-row" }, el("span", { text: "Channel" }), channel), el("div", { class: "oc-body slack-msg", text: b.text })),
		el("div", { class: "ac-actions" },
			el("button", { class: "btn primary", onclick: () => backend.connections.act("slack", "post", { channel: b.channel, text: b.text })
				.then(() => { b.state = "posted"; b.postedAt = Date.now(); refresh(chat, msg); }, (e) => toast(`Couldn't post: ${e.message}`)) }, svg("check"), "Post"),
			el("button", { class: "btn ghost", onclick: () => { b.state = "cancelled"; refresh(chat, msg); } }, "Cancel")));
}

function doubleCheck(chat, msg) {
	if (msg.blocks.some((b) => b.kind === "verify")) return;
	const block = { kind: "verify", state: "running", at: Date.now() };
	addBlock(chat, msg, block);
	const tools = [...new Set(msg.blocks.filter((b) => b.kind === "steps").flatMap((b) => b.steps.map((st) => st.tool)).filter(Boolean))];
	backend.verify(chat.id, { messageId: msg.id, tools }).then(
		(result) => {
			Object.assign(block, { state: "done", at: Date.now() }, result);
			refresh(chat, msg);
			if (!viewing(chat)) notifier.push({ title: "pi double-checked an answer", body: `${chat.title}: ${block.title}`, chatId: chat.id, icon: "shieldCheck" });
		},
		(e) => { msg.blocks = msg.blocks.filter((b) => b !== block); refresh(chat, msg); toast(`Couldn't double-check: ${e.message}`); },
	);
}

function renderVerify(b) {
	if (b.state === "running") return el("div", { class: "verify run" }, spinner(), "pi is double-checking with a second source…");
	return el("div", { class: "verify ok" },
		el("span", { class: "v-ic" }, svg("shieldCheck")),
		el("div", { class: "v-text" }, el("div", { class: "v-t", text: `Double-checked: ${b.title}` }), el("div", { class: "v-d" }, b.detail, b.sources.length ? el("span", { class: "v-src" }, b.sources.map(badge)) : null)),
		el("span", { class: "v-time", text: fmtTime(b.at) }));
}

// ---------- "what does this mean?": dotted words in answers ----------
function withTerms(node) {
	const seen = new Set();
	const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("a, code, button") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
	const texts = [];
	while (walker.nextNode()) texts.push(walker.currentNode);
	for (const t of texts) {
		const hit = GLOSSARY.filter((g) => !seen.has(g.term)).map((g) => ({ g, m: g.re.exec(t.nodeValue) })).filter((x) => x.m).sort((a, b) => a.m.index - b.m.index)[0];
		if (!hit) continue;
		seen.add(hit.g.term);
		const word = t.splitText(hit.m.index);
		const rest = word.splitText(hit.m[0].length);
		word.replaceWith(el("button", { class: "term", type: "button", title: "What does this mean?", onclick: (e) => showTerm(e.currentTarget, hit.g) }, word.nodeValue));
		texts.push(rest);
	}
	return node;
}

function showTerm(anchor, g) {
	popover(anchor, el("div", { class: "pop-note term-pop" },
		el("div", { class: "pn-t" }, svg("help"), g.term), el("p", { text: g.def }),
		el("button", { class: "link-btn", onclick: () => { closePopover(); askPi(`What does “${g.term}” mean? Show me an example from our data.`); } }, "Ask pi for an example", svg("chevronRight"))));
}

function askPi(text) {
	const chat = state.view === "chat" ? currentChat() : null;
	(chat ? chat.draft : state.homeDraft).text = text;
	active.composer?.refresh();
	active.composer?.focus();
}

// ---------- activity: what pi did today ----------
function activityItems() {
	const isToday = (t) => new Date(t).toDateString() === new Date().toDateString();
	const items = [];
	for (const c of state.chats) {
		for (const m of c.messages) {
			if (m.role !== "assistant" || !m.at || !isToday(m.at)) continue;
			for (const b of m.blocks) {
				if (b.kind === "steps") for (const st of b.steps) if (st.state === "done") items.push({ at: m.at, tool: st.tool, text: st.label, chat: c });
				if (b.kind === "file") items.push({ at: m.doneAt ?? m.at, icon: "download", text: `Made “${b.name}”`, chat: c, kind: "file" });
				if (b.kind === "approval" && b.state !== "pending") {
					const undo = b.applied && !b.undone && b.undo && !b.undoing ? () => undoApproval(c, b) : null;
					items.push({ at: b.at ?? m.at, icon: b.undone ? "undo" : b.applied ? "check" : "x", chat: c, kind: b.applied && !b.undone ? "change" : "", undo,
						text: b.undone ? `Undid the change to “${b.doc}”` : b.applied ? `Changed “${b.doc}” after you approved` : `Didn't change “${b.doc}” (you said no)` });
				}
				if (b.kind === "verify" && b.state === "done") items.push({ at: b.at, icon: "shieldCheck", text: `Double-checked: ${b.title}`, chat: c });
				if (b.kind === "sent" || (b.kind === "slack" && b.state === "posted")) items.push({ at: b.postedAt ?? b.at, icon: b.kind === "slack" ? "hash" : "folder", text: b.kind === "slack" ? `Posted to ${b.channel} after you said OK` : b.text, chat: c, kind: "change" });
				if (b.kind === "draft") items.push({ at: b.at, icon: "mail", text: `Saved an email draft in your ${b.app}`, chat: c });
			}
		}
	}
	for (const r of state.routines) if (r.status === "done") items.push({ at: new Date().setHours(8, 0, 0, 0), icon: "clock", text: `Routine “${r.title}”: ${r.result}` });
	return items.sort((a, b) => b.at - a.at);
}

function renderActivity() {
	const items = activityItems();
	const count = (f) => items.filter(f).length;
	const tile = (n, label) => el("div", { class: "act-tile" }, el("div", { class: "at-n", text: String(n) }), el("div", { class: "at-l", text: label }));
	fill(viewEl, el("div", { class: "page" }, el("div", { class: "page-inner" },
		el("h1", { text: "What pi did today" }),
		el("p", { class: "sub", text: "Every lookup and every change, in plain words. Nothing changes without your OK." }),
		el("div", { class: "act-sum" },
			tile(count((i) => i.tool), "things looked up"), tile(count((i) => i.kind === "file"), "files made"),
			tile(count((i) => i.kind === "change"), "changes you approved"), tile(0, "changes without asking")),
		items.length
			? el("div", { class: "act-list" }, items.map((it) =>
					el("div", { class: "act-row" },
						el("span", { class: "act-time", text: fmtTime(it.at) }),
						el("span", { class: "act-dot" }, it.tool ? badge(it.tool) : svg(it.icon)),
						el("span", { class: "act-text" }, it.text, it.chat ? el("button", { class: "link-btn inline", onclick: () => openChat(it.chat.id), text: `in “${it.chat.title}”` }) : null),
						it.undo ? el("button", { class: "btn", onclick: it.undo }, svg("undo"), "Undo") : null)))
			: el("div", { class: "act-empty" }, makePi({ size: 64, mood: "sleep", still: true }), el("p", { text: "Nothing yet today. Ask pi something and it shows up here." })))));
}

// ---------- notifications ----------
function openBell(anchor) {
	const items = notifier.items();
	const browser = browserSupport();
	popover(anchor, el("div", { class: "bell-pop" },
		el("div", { class: "bp-head" }, el("strong", { text: "Notifications" }),
			items.some((i) => !i.read) ? el("button", { class: "link-btn", onclick: () => { notifier.markAllRead(); closePopover(); } }, "Mark all read") : null),
		settings.notify && browser === "granted" ? null : el("div", { class: "bp-cta" }, svg("bell"),
			el("span", { text: browser === "denied" ? "Your browser is blocking pings from pi. Allow them in the site settings." : "Get a browser ping when pi needs you or finishes, even in another tab." }),
			browser === "denied" || browser === "unsupported" ? null : el("button", { class: "btn primary", onclick: () => { closePopover(); enableBrowserNotifications(); } }, "Turn on")),
		items.length
			? el("div", { class: "bp-list" }, items.map((it) =>
					el("button", { class: `bp-item${it.read ? "" : " unread"}`, onclick: () => { closePopover(); notifier.open(it); } },
						el("span", { class: "mi-icon" }, svg(it.icon)),
						el("span", { class: "mi-text" }, el("div", { class: "mi-t", text: it.title }), it.body ? el("div", { class: "mi-d", text: it.body }) : null),
						el("span", { class: "bp-when", text: fmtWhen(it.at) }))))
			: el("div", { class: "menu-empty", text: "You're all caught up." })), { align: "end", cls: "bell-wrap" });
}

async function enableBrowserNotifications() {
	const result = await askBrowserPermission();
	settings.notify = result === "granted";
	saveSettings();
	if (result === "granted") { notifier.test(); toast("Browser notifications are on"); }
	else toast(result === "unsupported" ? "This browser can't show notifications" : "Your browser blocked notifications. Allow them in the site settings to turn them on.");
	renderTopbar();
	return result;
}

async function loadNotifications() {
	for (const n of await backend.notifications()) notifier.push(n);
}

// ---------- your private workspace ----------

function showModal(label, ...kids) {
	fill(modalEl, el("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": label }, ...kids));
	modalEl.hidden = false;
	(modalEl.querySelector(".btn.primary") ?? modalEl.querySelector(".modal button"))?.focus();
}
const modalHead = (title) => el("div", { class: "modal-head" }, el("h2", { text: title }), el("button", { class: "icon-btn", "aria-label": "Close", html: icon("x"), onclick: closeModal }));

function openWorkspace() {
	const ws = state.ws;
	const busy = ws.status !== "ready";
	const known = ws.usedMb != null && ws.quotaGb != null;
	const pct = known ? Math.max(2, Math.round((ws.usedMb / (ws.quotaGb * 1024)) * 100)) : 0;
	const points = ws.restorePoints ?? [];
	const restoreSel = el("select", { class: "select", "aria-label": "Restore point", disabled: busy || !points.length }, points.map((p) => el("option", { value: p.id, text: p.label })));
	showModal("Your private workspace",
		modalHead("Your private workspace"),
		el("p", { class: "ws-intro", text: `Your chats, your files and anything pi runs for you live in your own private space on ${org.name ? `${org.name}'s pi server` : "the pi server"}. Nobody else can see it, and if something goes wrong in it, it can't affect anyone else.` }),
		el("div", { class: "ws-facts" },
			el("div", { class: "ws-fact" }, el("span", { class: "k", text: "Status" }), el("span", { class: `ws-state ${ws.status}` }, el("span", { class: "dot" }), { ready: "Ready", restarting: "Restarting…", restoring: "Restoring files…" }[ws.status])),
			el("div", { class: "ws-fact" }, el("span", { class: "k", text: "Storage" }),
				el("span", { class: "v" }, el("span", { class: "meter" }, el("span", { style: `width:${pct}%` })), known ? `${ws.usedMb} MB of ${ws.quotaGb} GB used` : "—")),
			el("div", { class: "ws-fact" }, el("span", { class: "k", text: "Kept for" }),
				el("span", { class: "v" }, ws.keepDays != null ? `${ws.keepDays} days, then deleted. Download anything you want to keep.` : "—",
					el("button", { class: "link-btn", onclick: () => toast("Demo: this would download a zip of all your files") }, svg("download"), "Download all my files")))),
		el("h3", { class: "ws-h", text: "Something not working?" }),
		el("div", { class: "set-row" },
			el("div", {}, el("div", { class: "t", text: "Restart my workspace" }), el("div", { class: "d", text: "Fixes most problems, like pi being stuck or slow. Your chats and files stay. Anything pi is doing right now stops." })),
			el("button", { class: "btn", disabled: busy, onclick: () => confirmAction({
				title: "Restart your workspace?", body: "Your chats and files stay exactly as they are. Anything pi is working on right now stops, and you can ask again afterwards.",
				ok: "Restart", run: restartWorkspace }) }, svg("retry"), "Restart")),
		el("div", { class: "set-row" },
			el("div", {}, el("div", { class: "t", text: "Restore my files" }), el("div", { class: "d", text: "Puts your files back to how they were at an earlier time. Anything newer is kept in a “Before restore” folder, so nothing is lost." })),
			el("div", { class: "restore-ctl" }, restoreSel,
				el("button", { class: "btn", disabled: busy, onclick: () => {
					const point = points.find((p) => p.id === restoreSel.value);
					if (!point) return;
					confirmAction({ title: `Restore your files to ${point.label.toLowerCase()}?`, body: "Files you or pi made after then move to a “Before restore” folder. Your chats don't change.",
						ok: "Restore files", run: () => restoreFiles(point) });
				} }, svg("clock"), "Restore"))),
		el("div", { class: "notice ws-note" }, svg("lock"), el("div", {}, el("strong", { text: "Only your workspace is affected. " }), "Nobody else's work changes, and company data can't be changed from here.")));
}

function confirmAction({ title, body, ok, run }) {
	showModal(title,
		modalHead(title),
		el("p", { class: "confirm-body", text: body }),
		el("div", { class: "confirm-actions" },
			el("button", { class: "btn ghost", onclick: openWorkspace }, "Cancel"),
			el("button", { class: "btn primary", onclick: () => { closeModal(); run(); } }, ok)));
}

let bannerTimer = null;
function banner(kind, content) {
	const b = $("#banner");
	clearTimeout(bannerTimer);
	if (!kind) return void (b.hidden = true);
	b.className = `banner ${kind}`;
	fill(b, ...[content].flat());
	b.hidden = false;
	if (kind === "ok") bannerTimer = setTimeout(() => (b.hidden = true), 4000);
}

/** Runs a workspace change on the backend with a banner while it works; the status line follows the backend's updates. */
async function workspaceTask(task, text, done) {
	banner("warn", [spinner(), el("span", { text })]);
	try {
		state.ws = await task();
		renderSidebar();
		banner("ok", [svg("check"), el("span", { text: done })]);
	} catch (e) {
		banner("warn", [svg("alert"), el("span", { text: `That didn't work: ${e.message}` })]);
	}
}

function restartWorkspace() {
	workspaceTask(() => backend.workspace.restart(), "Restarting your private workspace. This takes about 10 seconds. Your chats and files are safe.", "Your workspace is back. Everything is where you left it.");
}

function restoreFiles(point) {
	const label = point.label.toLowerCase();
	workspaceTask(() => backend.workspace.restore(point.id), `Putting your files back to ${label}…`, `Your files are back to ${label}. Newer files are in “Before restore”.`);
}

// ---------- sign-in (the shared server's front door) ----------
/** Your name, avatar and the company's name and logo, wherever the page shows them; placeholders until they're known. */
function applyIdentity() {
	const avatar = $("#me-avatar");
	if (me?.initials) { avatar.textContent = me.initials; avatar.style.background = me.color; avatar.style.color = "#fff"; }
	else { avatar.innerHTML = icon("users"); avatar.style.background = ""; avatar.style.color = ""; }
	$("#me-name").textContent = me?.fullName || me?.email || "You";
	$("#me-sub").textContent = org.name ? `${org.name} workspace` : "Your workspace";
	$("#brand-name").textContent = org.name || "pi";
	const logo = $(".brand-logo");
	if (org.logo) {
		const img = el("img", { class: "brand-logo img", src: org.logo, alt: `${org.name || "Company"} logo` });
		logo.replaceWith(img);
		$('link[rel="icon"]').href = org.logo;
	} else if (logo.tagName === "IMG") {
		logo.replaceWith(el("span", { class: "brand-logo", text: "π" }));
	}
	if (booted) renderTopbar();
}

/** The demo stands in for the front door's Google sign-in: whoever signs in is who the whole UI is about. */
function showSignIn() {
	const wrap = $("#signin");
	const card = el("div", { class: "signin-card" });
	const name = el("input", { class: "signin-input", id: "signin-name", type: "text", autocomplete: "name", placeholder: "Your name", "aria-label": "Your name" });
	const email = el("input", { class: "signin-input", id: "signin-email", type: "email", autocomplete: "email", placeholder: "Work email", "aria-label": "Work email" });
	const error = el("div", { class: "signin-error", role: "alert" });
	const intro = () => fill(card,
		el("div", { class: "signin-title", text: org.name ? `Sign in to pi at ${org.name}` : "Sign in to pi" }),
		el("div", { class: "signin-sub", text: "Use your work Google account. Your chats and files stay in your own private workspace." }),
		el("form", { class: "signin-form", onsubmit: (e) => { e.preventDefault(); start(); } },
			el("div", { class: "signin-demo", text: "Demo: in the real app, your name and email come from Google." }),
			name, email, error,
			el("button", { class: "signin-button", type: "submit" }, "Sign in with Google")),
		el("span", { class: "signin-fine", text: "Only you can see your workspace." }));
	const step = (label, st) => el("div", { class: `signin-step ${st}` }, st === "done" ? svg("check") : st === "running" ? spinner() : el("span", { class: "dot" }), el("span", { text: label }));
	async function start() {
		try {
			me = await backend.auth.signIn({ fullName: name.value, email: email.value });
		} catch (e) {
			error.textContent = e.message;
			email.focus();
			return;
		}
		org = await backend.org(me);
		applyIdentity();
		const steps = [me.email ? `Signed in as ${me.email}` : "Signed in", "Getting your private workspace ready", "Loading your chats"];
		for (let i = 0; i <= steps.length; i++) {
			fill(card,
				el("div", { class: "signin-title", text: me.first ? `Welcome, ${me.first}` : "Welcome" }),
				el("div", { class: "signin-steps" }, steps.map((t, j) => step(t, j < i ? "done" : j === i ? "running" : "todo"))));
			await new Promise((r) => setTimeout(r, i === 1 ? 1300 : 700));
		}
		wrap.hidden = true;
		render();
		active.composer?.focus();
	}
	intro();
	fill(wrap, card);
	wrap.hidden = false;
}

async function signOut() {
	await backend.auth.signOut();
	me = null;
	applyIdentity();
	closeModal();
	showSignIn();
}

// ---------- settings ----------
function openSettings() {
	const seg = (key, options) => {
		const box = el("div", { class: "seg", role: "group" });
		const draw = () => fill(box, ...options.map(([v, label]) => el("button", { class: settings[key] === v ? "on" : "", "aria-pressed": String(settings[key] === v), onclick: () => { settings[key] = v; saveSettings(); draw(); render(); }, text: label })));
		draw();
		return box;
	};
	const sw = el("button", { class: `switch${settings.advanced ? " on" : ""}`, role: "switch", "aria-checked": String(settings.advanced), "aria-label": "Show technical details",
		onclick: () => { settings.advanced = !settings.advanced; saveSettings(); sw.classList.toggle("on", settings.advanced); sw.setAttribute("aria-checked", String(settings.advanced)); render(); } });
	const swatches = el("div", { class: "swatches", role: "radiogroup", "aria-label": "Colors" });
	const drawSwatches = () => fill(swatches, PALETTES.map(([id, name]) => el("button", {
		class: `swatch${settings.palette === id ? " on" : ""}`, "data-palette": id, role: "radio", "aria-checked": String(settings.palette === id), title: name,
		onclick: () => { settings.palette = id; saveSettings(); drawSwatches(); render(); },
	}, makePi({ size: 34, mood: settings.palette === id ? "happy" : "idle", still: true }), el("span", { text: name }))));
	drawSwatches();
	const notifySw = el("button", { class: `switch${settings.notify ? " on" : ""}`, role: "switch", "aria-checked": String(settings.notify), "aria-label": "Browser notifications",
		onclick: async () => {
			if (settings.notify) { settings.notify = false; saveSettings(); } else await enableBrowserNotifications();
			notifySw.classList.toggle("on", settings.notify);
			notifySw.setAttribute("aria-checked", String(settings.notify));
		} });
	const lively = el("button", { class: `switch${settings.lively ? " on" : ""}`, role: "switch", "aria-checked": String(settings.lively), "aria-label": "Animated pi",
		onclick: () => { settings.lively = !settings.lively; saveSettings(); lively.classList.toggle("on", settings.lively); lively.setAttribute("aria-checked", String(settings.lively)); } });
	fill(modalEl, 
		el("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
			el("div", { class: "modal-head" }, el("h2", { text: "Settings" }), el("button", { class: "icon-btn", "aria-label": "Close", html: icon("x"), onclick: closeModal })),
			el("div", { class: "set-row stack" }, el("div", {}, el("div", { class: "t", text: "Colors" }), el("div", { class: "d", text: "Pick a color for pi and the whole app." })), swatches),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Appearance" })), seg("theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]])),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Animated pi" }), el("div", { class: "d", text: "pi blinks, waves and reacts. Turn off for a calmer screen." })), lively),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Browser notifications" }), el("div", { class: "d", text: "A ping when pi needs your OK, finishes a task, or a teammate replies, if pi isn't already on your screen." })), notifySw),
			MODELS.length ? el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Model" }), el("div", { class: "d", text: "Which model pi uses. You can also switch it in the message box." })),
				el("select", { class: "select", "aria-label": "Model", onchange: (e) => { settings.model = e.target.value; saveSettings(); render(); } },
					MODELS.map((m) => el("option", { value: m.id, selected: m.id === settings.model, text: m.name })))) : null,
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Show technical details" }), el("div", { class: "d", text: "Shows the exact tool call in each step, and an Advanced page in the menu." })), sw),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Account" }), el("div", { class: "d", text: me?.email ? `Signed in with Google as ${me.email}` : "Not signed in" })),
				backend.auth.mode !== "none" && me ? el("button", { class: "btn", onclick: signOut }, "Sign out") : null),
			backend.demo ? [
				el("div", { class: "set-group", text: "Demo only" }),
				el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Busy server" }), el("div", { class: "d", text: "Your next message waits in line for a moment, as it would when many people use pi at once." })),
					el("button", { class: "btn", onclick: () => { backend.demo.busyNext(); closeModal(); toast("Your next message will wait in line"); } }, "Try it")),
				el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Reset this demo" }), el("div", { class: "d", text: "Clears your chats, settings and sign-in in this browser." })),
					el("button", { class: "btn", onclick: async () => { try { localStorage.removeItem(SETTINGS_KEY); } catch {} await backend.auth.signOut(); location.reload(); } }, "Reset")),
			] : null));
	modalEl.hidden = false;
	modalEl.querySelector(".modal button")?.focus();
}
function closeModal() {
	modalEl.hidden = true;
}

// ---------- wiring ----------
function wire() {
	document.querySelectorAll("[data-icon]").forEach((n) => (n.innerHTML = icon(n.dataset.icon)));
	$("#sb-close").innerHTML = icon("x");
	applyIdentity();
	backend.on("connections", async () => { conns = await backend.connections.list(); render(); });
	backend.on("workspace", async () => { state.ws = await backend.workspace.get(); renderSidebar(); });
	$("#open-workspace").onclick = openWorkspace;
	$("#new-chat").onclick = () => { state.homeDraft = newDraft(); go("home"); };
	document.querySelectorAll("[data-nav]").forEach((b) => (b.onclick = () => go(b.dataset.nav)));
	$("#chat-search").addEventListener("input", (e) => { state.search = e.target.value; renderSidebar(); });
	$("#open-settings").onclick = openSettings;
	$("#sb-open").onclick = () => { app.classList.add("sb-open"); updateScrim(); };
	$("#sb-close").onclick = closeSidebar;
	$("#sb-collapse").onclick = toggleRail;
	$("#bell").onclick = (e) => openBell(e.currentTarget);
	$("#share-btn").onclick = () => currentChat() && openShare(currentChat());
	setRail(!!settings.rail);
	$(".sb-search").addEventListener("click", () => { if (settings.rail && !isNarrow()) { toggleRail(); $("#chat-search").focus(); } });
	scrim.onclick = () => { closeSidebar(); if (isNarrow() && state.panelOpen) { state.panelOpen = false; renderPanel(); renderTopbar(); } };
	$("#panel-toggle").onclick = () => { state.panelOpen = !state.panelOpen; renderPanel(); renderTopbar(); };
	$("#panel-close").onclick = () => { state.panelOpen = false; renderPanel(); renderTopbar(); };
	modalEl.addEventListener("mousedown", (e) => { if (e.target === modalEl) closeModal(); });
	document.addEventListener("mousedown", (e) => { if (openMenuRef && !openMenuRef.root.contains(e.target)) openMenuRef.close(); });
	document.addEventListener("click", (e) => {
		const a = e.target.closest?.('a[href^="#demo"]');
		if (a) { e.preventDefault(); toast(a.getAttribute("href") === "#demo-excel" ? "Demo: this would open the workbook in Excel" : "Demo: this would open the sheet in Google Sheets"); }
	});
	document.addEventListener("keydown", (e) => {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b" && !isNarrow()) { e.preventDefault(); return toggleRail(); }
		if (e.key !== "Escape") return;
		if (!modalEl.hidden) return closeModal();
		if (openMenuRef) return openMenuRef.close();
		if (app.classList.contains("sb-open")) return closeSidebar();
		const chat = currentChat();
		if (state.view === "chat" && chat?.running) stopChat(chat);
	});
	let lastNarrow = isNarrow();
	addEventListener("resize", () => {
		if (isNarrow() !== lastNarrow) {
			lastNarrow = isNarrow();
			state.panelOpen = !lastNarrow;
			renderPanel();
			renderTopbar();
		}
		updateScrim();
	});

	// drag and drop files anywhere
	const overlay = $("#drop-overlay");
	let depth = 0;
	const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
	addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; });
	addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
	addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
	addEventListener("drop", (e) => {
		if (!hasFiles(e) || !caps.files) return;
		e.preventDefault();
		depth = 0;
		overlay.hidden = true;
		const files = [...e.dataTransfer.files].map((f) => ({ name: f.name, size: f.size, type: f.type, file: f }));
		if (active.composer) return active.composer.addFiles(files);
		state.homeDraft.attachments.push(...files);
		go("home");
	});
}

/** Every chat the backend has, drawn from its saved events, then kept live. */
async function loadChats() {
	for (const summary of await backend.sessions.list()) {
		const chat = newChat(summary);
		state.chats.push(chat);
		for (const ev of await backend.sessions.history(chat.id)) applyEvent(chat, ev, { live: false });
		chat.updated = new Date(summary.updated);
		chat.model = null;
		follow(chat);
	}
}

applyTheme();
wire();
await loadChats();
await loadNotifications();
booted = true;
render();
if (backend.auth.mode === "demo" && (!me || new URL(location.href).searchParams.get("signin") === "1")) showSignIn();
window.__simpleMock = { state, settings, conns: () => conns, team, notifier, backend, me: () => me, org: () => org };
