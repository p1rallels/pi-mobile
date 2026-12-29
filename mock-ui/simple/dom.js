// Tiny DOM helpers shared by the simple-layout modules.
import { icon } from "./icons.js";

export const $ = (s, r = document) => r.querySelector(s);

export function el(tag, props = {}, ...kids) {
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

export const svg = (name, cls) => {
	const t = document.createElement("template");
	t.innerHTML = icon(name, cls);
	return t.content.firstChild;
};

export const spinner = () => el("span", { class: "spinner", "aria-label": "Working" });

/** replaceChildren, minus the nulls and falses it would print as text. */
export const fill = (node, ...kids) => node.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

export const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "9:18 AM" today, "Yesterday", or a weekday / date. */
/** A message time: just the time today, "Yesterday 4:53 PM" or "Monday 4:53 PM" before that. */
export function fmtStamp(t) {
	const when = fmtWhen(t);
	return when === fmtTime(t) ? when : `${when} ${fmtTime(t)}`;
}

export function fmtWhen(t) {
	const day = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
	if (day <= 0) return fmtTime(t);
	if (day === 1) return "Yesterday";
	return new Date(t).toLocaleDateString([], day < 7 ? { weekday: "long" } : { month: "short", day: "numeric" });
}

// ---------- popover: one at a time, anchored to a button, closes on outside click or Escape ----------
let openPop = null;

export function closePopover() {
	if (!openPop) return false;
	openPop.cleanup();
	openPop.box.remove();
	openPop.anchor?.setAttribute("aria-expanded", "false");
	openPop = null;
	return true;
}

export function popover(anchor, content, { align = "start", cls = "" } = {}) {
	closePopover();
	const box = el("div", { class: `popover ${cls}`, role: "dialog" }, content);
	document.body.append(box);
	const r = anchor.getBoundingClientRect();
	const b = box.getBoundingClientRect();
	const left = Math.max(8, Math.min(align === "end" ? r.right - b.width : r.left, innerWidth - b.width - 8));
	const below = r.bottom + 6;
	const top = below + b.height > innerHeight - 8 ? Math.max(8, r.top - b.height - 6) : below;
	box.style.left = `${left}px`;
	box.style.top = `${top}px`;
	const onDown = (e) => {
		if (!box.contains(e.target) && !anchor.contains(e.target)) closePopover();
	};
	const onKey = (e) => {
		if (e.key === "Escape") {
			e.stopPropagation();
			closePopover();
		}
	};
	setTimeout(() => {
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey, true);
	});
	anchor.setAttribute("aria-expanded", "true");
	openPop = { box, anchor, cleanup: () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey, true); } };
	return box;
}

/** A list of menu rows for a popover. items: { icon, title, desc?, onClick, disabled? } */
export const menuList = (items) =>
	el("div", { class: "pop-list", role: "menu" },
		items.filter(Boolean).map((it) =>
			el("button", { class: "menu-item", role: "menuitem", disabled: it.disabled, onclick: () => { closePopover(); it.onClick(); } },
				el("span", { class: "mi-icon" }, svg(it.icon)),
				el("span", { class: "mi-text" }, el("div", { class: "mi-t", text: it.title }), it.desc ? el("div", { class: "mi-d", text: it.desc }) : null))));
