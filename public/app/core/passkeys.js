// A passkey per device, the parts outside the lock card: the banner where an unlocked page approves (with a check of
// its own) or denies other devices' requests to add a passkey, and the list of the host's passkeys. The lock card's
// side (asking, showing the code, registering once approved) lives in faceid.js, which wires these up.

/** What the host's refusals mean, for people. */
const MESSAGES = {
	faceid_not_enrolled: "This host has no passkey yet: unlock enrolls the first one.",
	faceid_no_passkey_for_device: "No passkey on this host works from this device yet. Add one for it.",
	passkey_request_not_found: "This request is gone: it ran out, or a newer one replaced it.",
	passkey_request_expired: "The request ran out. Ask again.",
	passkey_request_pending: "The request isn't approved yet.",
	passkey_request_approved: "The request is already approved.",
	passkey_request_denied: "The request was denied.",
	passkey_request_used: "The request was already used.",
	own_passkey_request: "Approve it from another device: a device can't approve its own request.",
	passkey_request_needs_device: "Approving needs a device certificate.",
	too_many_passkey_requests: "Too many requests from this device. Try again later.",
	too_many_open_passkey_requests: "Too many requests are waiting. Try again in a few minutes.",
	credential_bound_to_another_device: "That passkey belongs to another device.",
	credential_already_registered: "This device's passkey is already registered: unlock with it.",
	last_passkey: "That's the host's last passkey: add another before removing it.",
	passkey_not_found: "That passkey is gone already.",
};

/** @param {unknown} error */
export function passkeyMessage(error) {
	const message = error instanceof Error ? error.message : String(error ?? "");
	return MESSAGES[/** @type {keyof typeof MESSAGES} */ (message)] ?? (message || "Something went wrong.");
}

/** "aB3x…9QzK": enough of a credential id to tell passkeys apart. @param {string} id */
export const shortPasskeyId = (id) => (id.length > 10 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id);

/** "123 456" @param {string} code */
export const spacedCode = (code) => (/^\d{6}$/.test(code) ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

/** @param {string} iso */
function shortDate(iso) {
	const at = new Date(iso);
	return Number.isNaN(at.getTime()) ? "—" : at.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * @typedef {{ id: string, deviceName: string | null, bound: boolean, thisDevice: boolean, approvedBy: string | null, createdAt: string, lastUsedAt: string }} PasskeyView
 * @typedef {{ requestId: string, code: string, deviceName: string, browser: string, expiresInSeconds: number }} ApprovalView
 * @typedef {{ getJson: (path: string) => Promise<any>, postJson: (path: string, body: unknown) => Promise<any> }} Api
 */

/** One line about a passkey for the list. @param {PasskeyView} passkey */
export function describePasskey(passkey) {
	const where = passkey.bound ? `${passkey.deviceName ?? "a device"}${passkey.thisDevice ? " (this device)" : ""}` : "any device";
	const approved = passkey.approvedBy ? `, approved on ${passkey.approvedBy}` : "";
	return { title: `${shortPasskeyId(passkey.id)} · ${where}`, meta: `added ${shortDate(passkey.createdAt)}${approved} · used ${shortDate(passkey.lastUsedAt)}` };
}

/** @param {Document} doc @param {string} tag @param {string} className @param {string} [text] */
function el(doc, tag, className, text) {
	const node = doc.createElement(tag);
	node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

/**
 * The banner on an unlocked page listing other devices' requests to add a passkey, with Approve and Deny. It polls
 * while `active()` says so (unlocked, in sight, on a host that takes requests). Approve runs a check of its own,
 * named for the request, through `ceremony` (the guard's, so it never overlaps an unlock prompt).
 * @param {{
 *   api: Api,
 *   webauthn: () => Promise<{ startAuthentication: (options: { optionsJSON: unknown }) => Promise<unknown> }>,
 *   active: () => boolean,
 *   ceremony: <T>(run: () => Promise<T>) => Promise<T>,
 *   doc?: Document,
 *   intervalMs?: number,
 * }} options
 */
export function createApprovalBanner({ api, webauthn, active, ceremony, doc = document, intervalMs = 4_000 }) {
	const banner = el(doc, "div", "faceid-approvals");
	banner.hidden = true;
	banner.setAttribute("role", "status");
	doc.body.append(banner);
	/** @type {ApprovalView[]} */
	let requests = [];
	/** @type {string | null} */
	let working = null;
	/** @type {{ requestId: string, text: string } | null} */
	let note = null;
	let polling = false;

	function render() {
		banner.replaceChildren();
		const shown = active() ? requests : [];
		banner.hidden = shown.length === 0;
		for (const request of shown) {
			const row = el(doc, "div", "faceid-approval");
			row.dataset.requestId = request.requestId;
			const text = el(doc, "div", "faceid-approval-text");
			text.append(
				el(doc, "div", "faceid-approval-title", `${request.deviceName} wants a passkey of its own`),
				el(doc, "div", "faceid-approval-meta", `${request.browser} · approve only if it shows ${spacedCode(request.code)}`),
			);
			if (note?.requestId === request.requestId) text.append(el(doc, "div", "faceid-approval-note", note.text));
			const approve = el(doc, "button", "faceid-approval-approve", working === request.requestId ? "Approving…" : "Approve");
			const deny = el(doc, "button", "faceid-approval-deny", "Deny");
			for (const button of [approve, deny]) {
				/** @type {HTMLButtonElement} */ (button).type = "button";
				/** @type {HTMLButtonElement} */ (button).disabled = working !== null;
			}
			approve.addEventListener("click", () => void decide(request, "approve"));
			deny.addEventListener("click", () => void decide(request, "deny"));
			row.append(text, approve, deny);
			banner.append(row);
		}
	}

	async function refresh() {
		if (!active()) {
			render();
			return;
		}
		if (polling) return;
		polling = true;
		try {
			const body = await api.getJson("/api/faceid/approvals");
			requests = Array.isArray(body?.requests) ? body.requests : [];
		} catch {
			requests = [];
		} finally {
			polling = false;
		}
		if (note && !requests.some((request) => request.requestId === note?.requestId)) note = null;
		render();
	}

	/** @param {ApprovalView} request @param {"approve" | "deny"} how */
	async function decide(request, how) {
		if (working) return;
		working = request.requestId;
		note = null;
		render();
		try {
			if (how === "deny") {
				await api.postJson("/api/faceid/approvals/deny", { requestId: request.requestId });
			} else {
				await ceremony(async () => {
					const challenge = await api.postJson("/api/faceid/challenge", { kind: "approve", requestId: request.requestId });
					const { startAuthentication } = await webauthn();
					const credential = await startAuthentication({ optionsJSON: challenge.options });
					await api.postJson("/api/faceid/verify", { challengeId: challenge.challengeId, credential });
				});
			}
		} catch (error) {
			note = { requestId: request.requestId, text: passkeyMessage(error) };
		} finally {
			working = null;
		}
		await refresh();
	}

	const timer = setInterval(() => void refresh(), intervalMs);
	return {
		refresh,
		stop: () => clearInterval(timer),
	};
}

/**
 * The host's passkeys: which device each one is bound to (or any device), when it was added and last used, and Remove,
 * which needs a fresh check (`ensureFresh`) and is refused for the last one.
 * @param {{ api: Api, ensureFresh: () => Promise<void>, confirm: (message: string) => boolean, doc?: Document }} options
 */
export function createPasskeyList({ api, ensureFresh, confirm, doc = document }) {
	const sheet = el(doc, "div", "faceid-sheet");
	const card = el(doc, "div", "faceid-sheet-card");
	card.setAttribute("role", "dialog");
	card.setAttribute("aria-label", "Passkeys");
	const head = el(doc, "div", "faceid-sheet-head");
	const close = el(doc, "button", "faceid-sheet-close", "Close");
	/** @type {HTMLButtonElement} */ (close).type = "button";
	head.append(el(doc, "div", "faceid-title", "Passkeys"), close);
	const list = el(doc, "div", "faceid-passkeys");
	const status = el(doc, "div", "faceid-sheet-status");
	card.append(head, list, status);
	sheet.append(card);
	doc.body.append(sheet);
	close.addEventListener("click", () => sheet.classList.remove("open"));
	sheet.addEventListener("click", (event) => {
		if (event.target === sheet) sheet.classList.remove("open");
	});

	/** @param {PasskeyView[]} passkeys */
	function render(passkeys) {
		list.replaceChildren();
		for (const passkey of passkeys) {
			const { title, meta } = describePasskey(passkey);
			const row = el(doc, "div", "faceid-passkey");
			row.dataset.passkeyId = passkey.id;
			const text = el(doc, "div", "faceid-passkey-text");
			text.append(el(doc, "div", "faceid-passkey-title", title), el(doc, "div", "faceid-passkey-meta", meta));
			const remove = /** @type {HTMLButtonElement} */ (el(doc, "button", "faceid-passkey-remove", "Remove"));
			remove.type = "button";
			remove.disabled = passkeys.length <= 1;
			remove.title = remove.disabled ? "The host's last passkey stays" : "Remove this passkey";
			remove.addEventListener("click", () => void removePasskey(passkey));
			row.append(text, remove);
			list.append(row);
		}
	}

	async function load() {
		status.textContent = "Loading…";
		try {
			const body = await api.getJson("/api/faceid/passkeys");
			render(Array.isArray(body?.passkeys) ? body.passkeys : []);
			status.textContent = "";
		} catch (error) {
			status.textContent = passkeyMessage(error);
		}
	}

	/** @param {PasskeyView} passkey */
	async function removePasskey(passkey) {
		const { title } = describePasskey(passkey);
		if (!confirm(`Remove passkey ${title}? It stops unlocking this host.`)) return;
		try {
			await ensureFresh();
			await api.postJson("/api/faceid/passkeys/remove", { id: passkey.id });
		} catch (error) {
			status.textContent = passkeyMessage(error);
			return;
		}
		await load();
	}

	return {
		open() {
			sheet.classList.add("open");
			void load();
		},
		close: () => sheet.classList.remove("open"),
	};
}
