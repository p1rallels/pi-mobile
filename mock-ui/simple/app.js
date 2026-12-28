// Simple-layout mock: a clickable Claude-style chat for non-technical teammates. Browser-only state, scripted answers
// from data.js, no backend. The point is to try the screens, not the plumbing.
import { ORG, USER, icon, CONNECTIONS, TOOL_META, AGENTS, HOME_CARDS, pickScenario, findClient, SEED } from "./data.js";

const $ = (s, r = document) => r.querySelector(s);
const app = $("#app");
const viewEl = $("#view");
const panelEl = $("#panel");
const panelBody = $("#panel-body");
const scrim = $("#scrim");
const modalEl = $("#modal");
const fileInput = $("#file-input");
const ABORT = Symbol("abort");

function el(tag, props = {}, ...kids) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (v == null || v === false) continue;
		if (k === "class") node.className = v;
		else if (k === "html") node.innerHTML = v;
		else if (k === "text") node.textContent = v;
		else if (k.startsWith("on")) node.addEventListener(k.slice(2).toLowerCase(), v);
		else node.setAttribute(k, v === true ? "" : v);
	}
	for (const kid of kids.flat(Infinity)) {
		if (kid == null || kid === false) continue;
		node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
	}
	return node;
}
const svg = (name, cls) => {
	const t = document.createElement("template");
	t.innerHTML = icon(name, cls);
	return t.content.firstChild;
};
const spinner = () => el("span", { class: "spinner", "aria-label": "Working" });
/** replaceChildren, minus the nulls and falses it would print as text. */
const fill = (node, ...kids) => node.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

// ---------- settings ----------
const SETTINGS_KEY = "pi-simple.settings";
const settings = { theme: "system", mode: "fast", advanced: false };
try {
	Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
} catch {}
// Optional branding without editing the code: localStorage "pi-simple.brand" =
// {"name": "Your Co", "logo": "/path/logo.png", "user": {"name": "Sam", "fullName": "Sam Lee", "initials": "SL", "email": "sam@your.co"}}.
const BRAND_KEY = "pi-simple.brand";
try {
	const brand = JSON.parse(localStorage.getItem(BRAND_KEY) || "{}");
	if (typeof brand.name === "string" && brand.name) ORG.name = brand.name;
	if (typeof brand.logo === "string" && brand.logo) ORG.logo = brand.logo;
	for (const k of ["name", "fullName", "initials", "email"]) if (typeof brand.user?.[k] === "string" && brand.user[k]) USER[k] = brand.user[k];
} catch {}
function saveSettings() {
	try {
		localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
	} catch {}
	applyTheme();
}
function applyTheme() {
	const dark = settings.theme === "dark" || (settings.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
	document.documentElement.dataset.theme = dark ? "dark" : "light";
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

// ---------- state ----------
const conns = CONNECTIONS.map((c) => ({ ...c }));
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
	firstRisk: true,
	ws: { status: "ready", usedMb: 120, quotaGb: 5, keepDays: 30 },
	demoBusy: false,
	homeDraft: newDraft(),
	agentFilter: "all",
	agentSearch: "",
};
let active = { list: null, scroll: null, composer: null };
let openMenuRef = null;

function newChat(created = new Date()) {
	return {
		id: nid(), title: "New chat", created, updated: created, messages: [], plan: null, planState: [], files: [],
		tools: new Set(), pending: null, pdf: null, lastClient: null, run: null, queue: [], draft: newDraft(),
	};
}
const currentChat = () => state.chats.find((c) => c.id === state.currentId) ?? null;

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
const badge = (toolId) => {
	const t = TOOL_META[toolId];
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

function download(name, blobOrFile) {
	if (!blobOrFile) return toast("Demo file: nothing to download");
	const url = URL.createObjectURL(blobOrFile);
	const a = el("a", { href: url, download: name });
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 4000);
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
	const seg = el("div", { class: "seg", role: "group", "aria-label": "Answer style" });
	const drawSeg = () =>
		fill(seg, 
			...["fast", "thorough"].map((m) =>
				el("button", {
					class: settings.mode === m ? "on" : "",
					"aria-pressed": String(settings.mode === m),
					title: m === "fast" ? "Quick answers for everyday questions" : "Takes a bit longer and double-checks numbers",
					onclick: () => {
						settings.mode = m;
						saveSettings();
						drawSeg();
					},
					text: m === "fast" ? "Fast" : "Thorough",
				}),
			),
		);
	drawSeg();
	const send = el("button", { class: "send", "aria-label": "Send" });
	root.append(chips, ta, el("div", { class: "cmp-bar" }, plusBtn, atBtn, seg, el("span", { class: "grow" }), send));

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
		const running = !!chat?.run;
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
		if (openMenuRef?.root === root) openMenuRef = null;
	}
	function showMenu(kind, head, items, token) {
		closeMenu();
		const box = el("div", { class: `menu${kind === "+" ? " small" : ""}`, role: "listbox" });
		menu = { el: box, items, sel: 0, kind, token };
		const draw = () =>
			fill(box, 
				head ? el("div", { class: "menu-head", text: head }) : null,
				items.length ? null : el("div", { class: "menu-empty", text: "Nothing matches" }),
				...items.map((it, i) => [
					it.group && it.group !== items[i - 1]?.group ? el("div", { class: "menu-head", text: it.group }) : null,
					el("button", { class: `menu-item${i === menu.sel ? " sel" : ""}`, role: "option", onmousedown: (e) => e.preventDefault(), onclick: () => { closeMenu(); it.pick(); } },
						it.badge ? el("span", { class: "tool-badge", style: `background:${it.badge.color};min-width:28px;height:28px;border-radius:8px;font-size:11px`, text: it.badge.short }) : el("span", { class: "mi-icon" }, svg(it.icon)),
						el("span", {}, el("div", { class: "mi-t", text: it.title }), it.desc ? el("div", { class: "mi-d", text: it.desc }) : null))]),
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
			...[["google", "Google Drive", "Drive"], ["microsoft", "OneDrive", "OneDrive"]].map(([id, title, where]) => ({
				icon: "folder", title: `From ${title}`,
				desc: conn(id).status === "connected" ? `Pick a file from your ${where}` : `Sign in to ${conn(id).provider} first`,
				pick: () => (conn(id).status === "connected" ? toast(`Demo: the ${title} picker would open here`) : go("connections")),
			})),
			{ icon: "fileText", title: "Use a sample PDF", desc: "For trying out the PDF skill", pick: () => addFiles([{ ...SAMPLE_PDF }]) },
		]);
	};
	atBtn.onclick = () => (menu?.kind === "@" ? closeMenu() : openTyped("@", "", null));
	send.onclick = () => (send.classList.contains("stop") ? stopRun(chat) : submit());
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

// ---------- conversation engine ----------
function sleep(run, ms) {
	if (run.instant) return Promise.resolve();
	return new Promise((res, rej) => {
		const t = setTimeout(() => { run.cancel = null; res(); }, ms);
		run.cancel = () => { clearTimeout(t); rej(ABORT); };
	});
}
function waitFor(run, block) {
	return new Promise((res, rej) => {
		block.resolve = (v) => { run.cancel = null; block.resolve = null; res(v); };
		run.cancel = () => rej(ABORT);
	});
}
function stopRun(chat) {
	const run = chat?.run;
	if (!run) return;
	run.aborted = true;
	run.cancel?.();
}

function sendMessage(chat, payload) {
	const msg = { id: nid(), role: "user", text: payload.text, attachments: payload.attachments ?? [], agent: payload.agent ?? null, undoBlock: payload.undoBlock ?? null };
	chat.files.push(...msg.attachments.map((a) => ({ dir: "in", ...a })));
	const pdf = msg.attachments.find((a) => /\.pdf$/i.test(a.name));
	if (pdf) chat.pdf = pdf;
	chat.updated = new Date();
	chat.messages.push(msg);
	if (chat.run) {
		msg.queued = true;
		chat.queue.push(msg);
		refresh(chat, msg);
		return;
	}
	refresh(chat, msg);
	respond(chat, msg);
}

async function respond(chat, userMsg, { instant = false } = {}) {
	const client = findClient(userMsg.text);
	if (client) chat.lastClient = client;
	const ctx = {
		text: userMsg.text, attachments: userMsg.attachments, agent: userMsg.agent, pending: chat.pending, chatPdf: chat.pdf,
		lastClient: chat.lastClient, thorough: !instant && settings.mode === "thorough", firstRisk: !instant && state.firstRisk,
		undoBlock: userMsg.undoBlock ?? null,
	};
	const sc = pickScenario(ctx);
	if (!instant && sc.id === "balance" && sc.plan) state.firstRisk = false;
	if (chat.title === "New chat" && sc.title !== "New chat") chat.title = sc.title;
	chat.pending = sc.pending ?? null;
	if (sc.pdf) chat.pdf = sc.pdf;
	if (sc.plan) {
		chat.plan = sc.plan;
		chat.planState = sc.plan.map(() => "todo");
	}
	const prev = chat.messages.filter((m) => m.role === "assistant").at(-1);
	const msg = { id: nid(), role: "assistant", blocks: [], status: "running", replyTo: userMsg.id, ctxPending: ctx.pending, feedback: null };
	chat.messages.push(msg);
	if (prev?.blocks.some((b) => b.kind === "choices" || b.kind === "attach")) {
		for (const b of prev.blocks) if (b.kind === "choices" || b.kind === "attach") b.used = true;
		refresh(chat, prev);
	}
	const run = { msg, aborted: false, cancel: null, instant };
	chat.run = run;
	refresh(chat, msg);
	renderSidebar();
	try {
		if (state.demoBusy && !instant) {
			state.demoBusy = false;
			msg.blocks.push({ kind: "queue" });
			refresh(chat, msg);
			await sleep(run, 2600);
			msg.blocks = msg.blocks.filter((b) => b.kind !== "queue");
			refresh(chat, msg);
		}
		await play(chat, run, sc.events);
		msg.status = "done";
	} catch (e) {
		if (e !== ABORT) throw e;
		markStopped(chat, msg);
	}
	chat.run = null;
	chat.updated = new Date();
	refresh(chat, msg);
	renderSidebar();
	if (chat.queue.length) {
		const next = chat.queue.shift();
		next.queued = false;
		refresh(chat, next);
		await respond(chat, next);
	}
}

async function play(chat, run, events) {
	const msg = run.msg;
	for (const ev of events) {
		if (run.aborted) throw ABORT;
		switch (ev.t) {
			case "progress":
				chat.planState = chat.plan.map((_, j) => (j < ev.i ? "done" : j === ev.i ? "running" : "todo"));
				break;
			case "step":
				await doStep(chat, run, ev);
				break;
			case "text":
				await doText(chat, run, ev.md);
				break;
			case "file": {
				const blob = ev.make();
				msg.blocks.push({ kind: "file", name: ev.name, size: ev.size, blob });
				chat.files.push({ dir: "out", name: ev.name, size: ev.size, blob });
				break;
			}
			case "approval": {
				const block = { kind: "approval", ...ev, state: "pending", msg };
				msg.blocks.push(block);
				refresh(chat, msg);
				const answer = run.instant ? "approve" : await waitFor(run, block);
				block.state = answer === "approve" ? "approved" : "cancelled";
				if (answer !== "approve") chat.planState = chat.planState.map((s) => (s === "done" ? s : "stopped"));
				refresh(chat, msg);
				if ((await play(chat, run, answer === "approve" ? ev.approve : ev.cancel)) === "halt") return "halt";
				if (answer === "approve") block.applied = true;
				break;
			}
			case "undone":
				if (ev.block) {
					ev.block.undone = true;
					refresh(chat, ev.block.msg);
				}
				break;
			case "connect": {
				const c = conn(ev.tool);
				if (run.instant || c.status === "connected") break;
				const block = { kind: "connect", tool: ev.tool, why: ev.why, state: "pending" };
				msg.blocks.push(block);
				refresh(chat, msg);
				const answer = await waitFor(run, block);
				if (answer === "connect") {
					c.status = "connected";
					c.checked = "just now";
					block.state = "done";
					renderSidebar();
					refresh(chat, msg);
					await sleep(run, 500);
				} else {
					block.state = "declined";
					if (chat.plan) chat.planState = chat.plan.map(() => "stopped");
					msg.blocks.push({ kind: "text", md: `OK, I'll stop here. You can connect ${c.name} any time from **Connections** in the menu.` });
					return "halt";
				}
				break;
			}
			default:
				msg.blocks.push({ kind: ev.t, ...ev });
		}
		refresh(chat, msg);
	}
}

async function doStep(chat, run, ev) {
	const msg = run.msg;
	let block = msg.blocks.at(-1);
	if (block?.kind !== "steps") {
		block = { kind: "steps", steps: [], open: false };
		msg.blocks.push(block);
	}
	const step = { tool: ev.tool, label: ev.run, detail: ev.detail, raw: ev.raw, state: "running", t0: performance.now() };
	block.steps.push(step);
	refresh(chat, msg);
	if (ev.slow && !run.instant) {
		await sleep(run, ev.ms * 0.7);
		step.state = "retry";
		step.label = ev.slow;
		refresh(chat, msg);
		await sleep(run, 1800);
		step.state = "running";
		step.label = ev.run;
		refresh(chat, msg);
		await sleep(run, ev.ms * 0.5);
	} else {
		await sleep(run, ev.ms * (settings.mode === "thorough" ? 1.25 : 1));
	}
	step.state = "done";
	step.label = ev.done;
	step.ms = run.instant ? ev.ms : performance.now() - step.t0;
	if (ev.tool) chat.tools.add(ev.tool);
}

async function doText(chat, run, text) {
	const block = { kind: "text", md: "", streaming: !run.instant };
	run.msg.blocks.push(block);
	if (run.instant) {
		block.md = text;
	} else {
		const parts = text.split(/(\s+)/);
		for (let i = 0; i < parts.length; i += 2) {
			block.md += parts[i] + (parts[i + 1] ?? "");
			refresh(chat, run.msg);
			await sleep(run, 16 + Math.random() * 26);
		}
	}
	block.streaming = false;
}

function markStopped(chat, msg) {
	for (const b of msg.blocks) {
		if (b.kind === "steps") for (const s of b.steps) if (s.state === "running" || s.state === "retry") { s.state = "stopped"; s.label = s.label.replace(/…$/, ""); }
		if (b.kind === "text") b.streaming = false;
		if ((b.kind === "approval" || b.kind === "connect") && b.state === "pending") b.state = b.kind === "approval" ? "cancelled" : "declined";
	}
	if (chat.plan) chat.planState = chat.planState.map((s) => (s === "done" ? s : "stopped"));
	msg.blocks.push({ kind: "note", text: "Stopped. Nothing else was done." });
	msg.status = "stopped";
}

function retry(chat, msg) {
	if (chat.run) return;
	const user = chat.messages.find((m) => m.id === msg.replyTo);
	if (!user) return;
	chat.messages = chat.messages.filter((m) => m !== msg);
	chat.files = chat.files.filter((f) => !msg.blocks.some((b) => b.kind === "file" && b.blob === f.blob));
	active.list?.querySelector(`[data-id="${msg.id}"]`)?.remove();
	chat.pending = msg.ctxPending;
	respond(chat, user);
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
			msg.queued ? el("div", { class: "queued-note", text: "Sent while pi was working. It'll read this next." }) : null);
	}
	const body = el("div", { class: "msg-body" }, msg.blocks.map((b) => renderBlock(chat, msg, b)));
	const last = msg.blocks.at(-1);
	const busy = last && ((last.kind === "steps" && last.steps.some((s) => s.state !== "done")) || (last.kind === "text" && last.streaming) || ["approval", "connect", "attach", "queue"].includes(last.kind));
	if (msg.status === "running" && !busy) body.append(el("div", { class: "thinking" }, spinner(), "Thinking…"));
	if (msg.status !== "running") body.append(messageActions(chat, msg));
	return el("div", { class: "msg assistant", "data-id": msg.id }, el("div", { class: "msg-avatar", "aria-hidden": "true", text: "π" }), body);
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
		fb("up"), fb("down"));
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
		case "steps": return renderSteps(chat, msg, b);
		case "text": return el("div", { class: `md${b.streaming ? " caret" : ""}`, html: md(b.md) });
		case "table": return renderTable(b);
		case "source": return el("div", { class: "source" }, svg("clock"), b.text);
		case "file": return fileCard(b.name, b.size, b.blob);
		case "note": return el("div", { class: "stopped-note", text: b.text });
		case "choices":
			if (b.used || msg !== chat.messages.filter((m) => m.role === "assistant").at(-1)) return null;
			return el("div", { class: "choices" }, b.options.map((o) => el("button", { class: "choice", onclick: () => { if (chat.run) return; b.used = true; refresh(chat, msg); sendMessage(chat, { text: o }); }, text: o })));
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
		default: return null;
	}
}

function renderSteps(chat, msg, b) {
	const running = b.steps.find((s) => s.state === "running" || s.state === "retry");
	const stopped = b.steps.some((s) => s.state === "stopped");
	const tools = [...new Set(b.steps.map((s) => s.tool).filter(Boolean))];
	const names = tools.map((t) => TOOL_META[t].name.replace(" & Sheets", ""));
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
					el("button", { class: "btn primary", onclick: () => b.resolve?.("approve") }, svg("check"), "Approve changes"),
					el("button", { class: "btn ghost", onclick: () => b.resolve?.("cancel") }, "Cancel"))
			: b.state === "approved"
				? approvedFooter(chat, b)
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
	sendMessage(chat, { text: `Undo the changes to “${b.doc}”`, agent: b.undo, undoBlock: b });
}

function renderConnect(chat, msg, b) {
	const c = conn(b.tool);
	return el("div", { class: `action-card${b.state === "pending" ? " pending" : ""}` },
		el("div", { class: "ac-head" }, el("span", { class: "conn-logo", style: `background:${c.color};width:30px;height:30px;border-radius:9px;font-size:12px`, text: c.short }),
			el("div", {}, el("div", { class: "ac-title", text: `Connect ${c.name}` }),
				el("div", { class: "ac-desc", text: `pi needs your ${c.provider} sign-in ${b.why}. pi never sees your password, and it asks before changing anything.` }))),
		b.state === "pending"
			? el("div", { class: "ac-actions" },
					el("button", { class: "btn primary", onclick: () => b.resolve?.("connect") }, `Sign in with ${c.provider}`),
					el("button", { class: "btn ghost", onclick: () => b.resolve?.("decline") }, "Not now"))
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
	const needSignIn = conns.filter((c) => c.status !== "connected").length;
	const cb = $("#conn-badge");
	cb.hidden = !needSignIn;
	cb.textContent = needSignIn ? "Sign in" : "";
	cb.title = `${needSignIn} of your apps ${needSignIn === 1 ? "isn't" : "aren't"} signed in`;

	const ws = $("#open-workspace");
	ws.dataset.status = state.ws.status;
	$("#ws-status").textContent = { ready: "Ready · only you can see it", restarting: "Restarting…", restoring: "Restoring files…" }[state.ws.status];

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
			el("span", { class: "t", text: c.title }), c.run ? el("span", { class: "dot-run", title: "Working" }) : null));
	}
	if (!chats.length) nodes.push(el("div", { class: "sb-empty", text: q ? "No chats match." : "Your chats will show here." }));
	fill(list, ...nodes);
}

function renderTopbar() {
	const chat = currentChat();
	const title = state.view === "chat" && chat ? chat.title : "";
	$("#topbar-title").textContent = title;
	document.title = title ? `${title} · pi` : `pi · ${ORG.name}`;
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
	state.view = "home";
	renderHome();
}

function renderHome() {
	const hour = new Date().getHours();
	const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
	const comp = composer({ draft: state.homeDraft, big: true, placeholder: "Ask anything, or describe a task…", onSend: startChat });
	active.composer = comp;
	const cards = HOME_CARDS.map((id) => AGENTS.find((a) => a.id === id)).map((a) =>
		el("button", { class: "card", onclick: () => { useAgent(a); comp.refresh(); comp.focus(true); } },
			el("span", { class: "card-icon" }, svg(a.icon)),
			el("span", {}, el("div", { class: "card-title", text: a.name }), el("div", { class: "card-desc", text: a.desc }))));
	fill(viewEl, 
		el("div", { class: "home" },
			el("div", { class: "home-inner" },
				el("div", { class: "hello" }, el("h1", { text: `${hello}, ${USER.name}` }), el("p", { text: "What can I help you with today?" })),
				comp.root,
				el("div", { class: "disclaimer", text: "Demo with sample data. pi can make mistakes, so check important numbers." }),
				el("div", { class: "cards" }, cards),
				el("div", { class: "home-links" },
					el("button", { class: "link-btn", onclick: () => go("agents") }, "Browse all agents & skills", svg("chevronRight")),
					el("div", { class: "conn-row" }, "Your apps:", conns.map(connPill))))));
	if (!isPhone()) comp.focus();
}

function useAgent(a) {
	state.homeDraft.agent = a.id;
	state.homeDraft.text = a.example;
}

function startChat(payload) {
	const chat = newChat();
	state.chats.unshift(chat);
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
	fill(viewEl, 
		el("div", { class: "chat" }, scroll,
			el("div", { class: "chat-bottom" }, el("div", { class: "chat-bottom-inner" }, comp.root,
				el("div", { class: "disclaimer", text: "Demo with sample data. pi can make mistakes, so check important numbers." })))));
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
	const planIcon = (s) =>
		s === "done" ? el("span", { class: "full" }, svg("check")) : s === "running" ? spinner() : s === "stopped" ? el("span", { class: "ring", style: "border-style:dashed" }) : el("span", { class: "ring" });
	const ins = chat.files.filter((f) => f.dir === "in");
	const outs = chat.files.filter((f) => f.dir === "out");
	const fileRow = (f, canDownload) => {
		const [k, label] = fileKind(f.name);
		return el("div", { class: "pn-file" }, el("span", { class: `file-icon ${k}`, text: label }),
			el("div", { class: "file-meta" }, el("div", { class: "file-name", text: f.name, title: f.name }), el("div", { class: "file-sub", text: fmtSize(f.size) })),
			canDownload ? el("button", { class: "icon-btn", title: `Download ${f.name}`, "aria-label": `Download ${f.name}`, html: icon("download"), onclick: () => download(f.name, f.blob) }) : null);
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
				? el("div", { class: "pn-tools" }, [...chat.tools].map((t) => el("span", { class: "pn-tool" }, badge(t), TOOL_META[t].name)))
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

// ---------- your private workspace ----------
const RESTORE_POINTS = [["morning", "This morning, 6:00"], ["yesterday", "Yesterday, 6:00"], ["twodays", "2 days ago, 6:00"]];

function showModal(label, ...kids) {
	fill(modalEl, el("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": label }, ...kids));
	modalEl.hidden = false;
	(modalEl.querySelector(".btn.primary") ?? modalEl.querySelector(".modal button"))?.focus();
}
const modalHead = (title) => el("div", { class: "modal-head" }, el("h2", { text: title }), el("button", { class: "icon-btn", "aria-label": "Close", html: icon("x"), onclick: closeModal }));

function openWorkspace() {
	const ws = state.ws;
	const busy = ws.status !== "ready";
	const pct = Math.max(2, Math.round((ws.usedMb / (ws.quotaGb * 1024)) * 100));
	const restoreSel = el("select", { class: "select", "aria-label": "Restore point", disabled: busy }, RESTORE_POINTS.map(([v, t]) => el("option", { value: v, text: t })));
	showModal("Your private workspace",
		modalHead("Your private workspace"),
		el("p", { class: "ws-intro", text: `Your chats, your files and anything pi runs for you live in your own private space on ${ORG.name}'s pi server. Nobody else can see it, and if something goes wrong in it, it can't affect anyone else.` }),
		el("div", { class: "ws-facts" },
			el("div", { class: "ws-fact" }, el("span", { class: "k", text: "Status" }), el("span", { class: `ws-state ${ws.status}` }, el("span", { class: "dot" }), { ready: "Ready", restarting: "Restarting…", restoring: "Restoring files…" }[ws.status])),
			el("div", { class: "ws-fact" }, el("span", { class: "k", text: "Storage" }),
				el("span", { class: "v" }, el("span", { class: "meter" }, el("span", { style: `width:${pct}%` })), `${ws.usedMb} MB of ${ws.quotaGb} GB used`)),
			el("div", { class: "ws-fact" }, el("span", { class: "k", text: "Kept for" }),
				el("span", { class: "v" }, `${ws.keepDays} days, then deleted. Download anything you want to keep.`,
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
					const label = RESTORE_POINTS.find(([v]) => v === restoreSel.value)[1];
					confirmAction({ title: `Restore your files to ${label.toLowerCase()}?`, body: "Files you or pi made after then move to a “Before restore” folder. Your chats don't change.",
						ok: "Restore files", run: () => restoreFiles(label) });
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

function workspaceBusy(status, text, done, ms) {
	state.ws.status = status;
	renderSidebar();
	banner("warn", [spinner(), el("span", { text })]);
	setTimeout(() => {
		state.ws.status = "ready";
		renderSidebar();
		banner("ok", [svg("check"), el("span", { text: done })]);
	}, ms);
}

function restartWorkspace() {
	for (const chat of state.chats) if (chat.run) stopRun(chat);
	workspaceBusy("restarting", "Restarting your private workspace. This takes about 10 seconds. Your chats and files are safe.", "Your workspace is back. Everything is where you left it.", 3500);
}

function restoreFiles(label) {
	workspaceBusy("restoring", `Putting your files back to ${label.toLowerCase()}…`, `Your files are back to ${label.toLowerCase()}. Newer files are in “Before restore”.`, 3000);
}

// ---------- sign-in (the shared server's front door) ----------
const SIGNIN_KEY = "pi-simple.signedIn";
const isSignedIn = () => { try { return localStorage.getItem(SIGNIN_KEY) === "1"; } catch { return false; } };

function showSignIn() {
	const wrap = $("#signin");
	const card = el("div", { class: "signin-card" });
	const intro = () => fill(card,
		el("div", { class: "signin-title", text: `Sign in to pi at ${ORG.name}` }),
		el("div", { class: "signin-sub", text: "Use your work Google account. Your chats and files stay in your own private workspace." }),
		el("button", { class: "signin-button", type: "button", onclick: start }, "Sign in with Google"),
		el("span", { class: "signin-fine", text: "Only you can see your workspace." }));
	const step = (label, st) => el("div", { class: `signin-step ${st}` }, st === "done" ? svg("check") : st === "running" ? spinner() : el("span", { class: "dot" }), el("span", { text: label }));
	const steps = [`Signed in as ${USER.email}`, "Getting your private workspace ready", "Loading your chats"];
	const progress = (i) => fill(card,
		el("div", { class: "signin-title", text: `Welcome, ${USER.name}` }),
		el("div", { class: "signin-steps" }, steps.map((t, j) => step(t, j < i ? "done" : j === i ? "running" : "todo"))));
	async function start() {
		for (let i = 0; i <= steps.length; i++) {
			progress(i);
			await new Promise((r) => setTimeout(r, i === 1 ? 1300 : 700));
		}
		try { localStorage.setItem(SIGNIN_KEY, "1"); } catch {}
		wrap.hidden = true;
		render();
		active.composer?.focus();
	}
	intro();
	fill(wrap, card);
	wrap.hidden = false;
}

function signOut() {
	try { localStorage.removeItem(SIGNIN_KEY); } catch {}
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
	fill(modalEl, 
		el("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
			el("div", { class: "modal-head" }, el("h2", { text: "Settings" }), el("button", { class: "icon-btn", "aria-label": "Close", html: icon("x"), onclick: closeModal })),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Appearance" })), seg("theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]])),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Answer style" }), el("div", { class: "d", text: "Thorough takes a bit longer and double-checks numbers." })), seg("mode", [["fast", "Fast"], ["thorough", "Thorough"]])),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Show technical details" }), el("div", { class: "d", text: "Shows the exact tool call in each step, and an Advanced page in the menu." })), sw),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Account" }), el("div", { class: "d", text: `Signed in with Google as ${USER.email}` })),
				el("button", { class: "btn", onclick: signOut }, "Sign out")),
			el("div", { class: "set-group", text: "Demo only" }),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Busy server" }), el("div", { class: "d", text: "Your next message waits in line for a moment, as it would when many people use pi at once." })),
				el("button", { class: "btn", onclick: () => { state.demoBusy = true; closeModal(); toast("Your next message will wait in line"); } }, "Try it")),
			el("div", { class: "set-row" }, el("div", {}, el("div", { class: "t", text: "Reset this demo" }), el("div", { class: "d", text: "Clears your chats, settings and sign-in in this browser." })),
				el("button", { class: "btn", onclick: () => { try { localStorage.removeItem(SETTINGS_KEY); localStorage.removeItem(SIGNIN_KEY); } catch {} location.reload(); } }, "Reset"))));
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
	$("#me-avatar").textContent = USER.initials;
	$("#me-name").textContent = USER.fullName;
	$("#me-sub").textContent = `${ORG.name} workspace`;
	$("#brand-name").textContent = ORG.name;
	if (ORG.logo) {
		$(".brand-logo").replaceWith(el("img", { class: "brand-logo img", src: ORG.logo, alt: `${ORG.name} logo` }));
		$('link[rel="icon"]').href = ORG.logo;
	}
	$("#open-workspace").onclick = openWorkspace;
	$("#new-chat").onclick = () => { state.homeDraft = newDraft(); go("home"); };
	document.querySelectorAll("[data-nav]").forEach((b) => (b.onclick = () => go(b.dataset.nav)));
	$("#chat-search").addEventListener("input", (e) => { state.search = e.target.value; renderSidebar(); });
	$("#open-settings").onclick = openSettings;
	$("#sb-open").onclick = () => { app.classList.add("sb-open"); updateScrim(); };
	$("#sb-close").onclick = closeSidebar;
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
		if (e.key !== "Escape") return;
		if (!modalEl.hidden) return closeModal();
		if (openMenuRef) return openMenuRef.close();
		if (app.classList.contains("sb-open")) return closeSidebar();
		const chat = currentChat();
		if (state.view === "chat" && chat?.run) stopRun(chat);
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
		if (!hasFiles(e)) return;
		e.preventDefault();
		depth = 0;
		overlay.hidden = true;
		const files = [...e.dataTransfer.files].map((f) => ({ name: f.name, size: f.size, type: f.type, file: f }));
		if (active.composer) return active.composer.addFiles(files);
		state.homeDraft.attachments.push(...files);
		go("home");
	});
}

async function seed() {
	for (const s of SEED) {
		const created = new Date(Date.now() - s.daysAgo * 86400000);
		const chat = newChat(created);
		const user = { id: nid(), role: "user", text: s.text, attachments: s.attachments, agent: null };
		chat.messages.push(user);
		chat.files.push(...s.attachments.map((a) => ({ dir: "in", ...a })));
		chat.pdf = s.attachments.find((a) => /\.pdf$/i.test(a.name)) ?? null;
		state.chats.push(chat);
		await respond(chat, user, { instant: true });
		chat.updated = created;
		chat.pending = null;
	}
}

applyTheme();
wire();
await seed();
render();
if (!isSignedIn() || new URL(location.href).searchParams.get("signin") === "1") showSignIn();
window.__simpleMock = { state, settings, conns };
