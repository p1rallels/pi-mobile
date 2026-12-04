// A passkey per device: this device's request to add a passkey of its own (asking, the code, waiting for approval,
// registering), which the lock card and the passkeys sheet both show; the banner where an unlocked page approves (with a
// check of its own) or denies other devices' requests; and the sheet listing the host's passkeys. faceid.js wires them
// to the lock: the card shows the request while the page is locked, and a passkey added counts as a check.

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

/**
 * This device's request to add a passkey: asked for, waiting for a device to approve it (the code on both), approved
 * (registering next), registering, or over (ended, added, cancelled). One per page; a new one replaces the old.
 * @typedef {(
 *   | { kind: "idle" }
 *   | { kind: "asking" }
 *   | { kind: "waiting", requestId: string, code: string, deviceName: string }
 *   | { kind: "approved", requestId: string, code: string, approvedBy: string, tried: boolean, error: string | null }
 *   | { kind: "registering", requestId: string, code: string, approvedBy: string }
 *   | { kind: "ended", message: string }
 *   | { kind: "added" }
 *   | { kind: "cancelled" }
 * )} PasskeyRequest
 * @typedef {"ask" | "cancel" | "create"} RequestAction
 */

/** The buttons a request view offers. @type {Record<RequestAction, string>} */
export const REQUEST_BUTTONS = { ask: "Add a passkey for this device", cancel: "Cancel", create: "Create passkey" };

/** Whether the request is still going: the page waits on the host, another device or the authenticator. @param {PasskeyRequest} state */
export const isRequestOpen = (state) => ["asking", "waiting", "approved", "registering"].includes(state.kind);

/**
 * What a view shows for this device's request: its text, the code, and what its button does. On the card registering
 * unlocks the page, so it says so; the sheet is open on an unlocked page.
 * @param {PasskeyRequest} state @param {"card" | "sheet"} place
 * @returns {{ text: string, code: string | null, action: RequestAction | null }}
 */
export function requestView(state, place) {
	switch (state.kind) {
		case "asking":
			return { text: "Asking the host…", code: null, action: null };
		case "waiting":
			return { text: `Approve on a device you already use: it shows ${state.deviceName}'s request with this code.`, code: state.code, action: "cancel" };
		case "approved": {
			const next = place === "card" ? "Create this device's passkey to unlock." : "Create this device's passkey.";
			return { text: state.error ?? `Approved on ${state.approvedBy}. ${next}`, code: state.code, action: "create" };
		}
		case "registering":
			return { text: "Creating this device's passkey…", code: state.code, action: null };
		case "ended":
			return { text: state.message, code: null, action: "ask" };
		case "added":
			return { text: "Added a passkey for this device.", code: null, action: "ask" };
		default:
			return { text: "", code: null, action: "ask" };
	}
}

/**
 * What the host's answer about a waiting request means: keep waiting, register (approved, and by whom), or it's over.
 * @param {any} view the body of `GET /api/faceid/enrollment`
 * @returns {{ kind: "pending" } | { kind: "approved", approvedBy: string } | { kind: "ended", message: string }}
 */
export function pollOutcome(view) {
	if (view?.state === "pending") return { kind: "pending" };
	if (view?.state === "approved") return { kind: "approved", approvedBy: typeof view.approvedBy === "string" ? view.approvedBy : "another device" };
	if (view?.state === "denied") return { kind: "ended", message: "Denied on the other device." };
	return { kind: "ended", message: passkeyMessage(`passkey_request_${String(view?.state)}`) };
}

/**
 * This device's request to add a passkey of its own, apart from any view: `ask` sends it and polls every `pollMs` until
 * a device approves it, then it registers by itself when the page has focus (whoever asked is waiting for this), else on
 * `create` or `resume`. Registering runs through `ceremony` (the guard's, so losing focus to the browser's sheet isn't
 * going away). Every change goes to `onChange`. Cancelling only stops the waiting: the host has no cancel, and its
 * request runs out or the next one replaces it.
 * @param {{
 *   api: Api,
 *   webauthn: () => Promise<{ startRegistration: (options: { optionsJSON: unknown }) => Promise<unknown> }>,
 *   ceremony: <T>(run: () => Promise<T>) => Promise<T>,
 *   hasFocus: () => boolean,
 *   onChange: (state: PasskeyRequest) => void,
 *   pollMs?: number,
 * }} options
 */
export function createPasskeyRequest({ api, webauthn, ceremony, hasFocus, onChange, pollMs = 2_000 }) {
	/** @type {PasskeyRequest} */
	let state = { kind: "idle" };
	/**
	 * The request under way; a new one or a stop replaces it, so the old one's late answers are dropped. `dropped`: it
	 * was cancelled while registering, so a registration that doesn't go through ends it instead of offering a retry.
	 * @typedef {{ timer: ReturnType<typeof setTimeout> | null, dropped: boolean }} Live
	 * @type {Live | null}
	 */
	let live = null;

	/** @param {PasskeyRequest} next */
	function set(next) {
		state = next;
		onChange(next);
	}

	function stop() {
		if (live?.timer) clearTimeout(live.timer);
		live = null;
	}

	/** @param {PasskeyRequest} next */
	function finish(next) {
		stop();
		set(next);
	}

	async function ask() {
		if (state.kind === "registering") return;
		stop();
		/** @type {Live} */
		const token = { timer: null, dropped: false };
		live = token;
		set({ kind: "asking" });
		try {
			const request = await api.postJson("/api/faceid/enrollment", {});
			if (live !== token) return;
			set({ kind: "waiting", requestId: request.requestId, code: request.code, deviceName: request.deviceName });
			schedule(token, request.requestId);
		} catch (error) {
			if (live === token) finish({ kind: "ended", message: passkeyMessage(error) });
		}
	}

	/** @param {Live} token @param {string} requestId */
	function schedule(token, requestId) {
		token.timer = setTimeout(() => void poll(token, requestId), pollMs);
	}

	/** @param {Live} token @param {string} requestId */
	async function poll(token, requestId) {
		if (live !== token || state.kind !== "waiting") return;
		const { code } = state;
		let view;
		try {
			view = await api.getJson(`/api/faceid/enrollment?id=${encodeURIComponent(requestId)}`);
		} catch (error) {
			if (live !== token) return;
			if (/** @type {any} */ (error)?.status === 404) finish({ kind: "ended", message: passkeyMessage("passkey_request_not_found") });
			else schedule(token, requestId);
			return;
		}
		if (live !== token) return;
		const outcome = pollOutcome(view);
		if (outcome.kind === "pending") {
			schedule(token, requestId);
			return;
		}
		if (outcome.kind === "ended") {
			finish(outcome);
			return;
		}
		set({ kind: "approved", requestId, code, approvedBy: outcome.approvedBy, tried: false, error: null });
		if (hasFocus()) void create();
	}

	async function create() {
		if (state.kind !== "approved") return;
		const { requestId, code, approvedBy } = state;
		const token = live;
		set({ kind: "registering", requestId, code, approvedBy });
		try {
			await ceremony(async () => {
				const challenge = await api.postJson("/api/faceid/challenge", { kind: "enroll", requestId });
				const { startRegistration } = await webauthn();
				const credential = await startRegistration({ optionsJSON: challenge.options });
				await api.postJson("/api/faceid/verify", { challengeId: challenge.challengeId, credential });
			});
		} catch (error) {
			if (token?.dropped) finish({ kind: "cancelled" });
			else if (error instanceof Error && error.message.startsWith("passkey_request_")) finish({ kind: "ended", message: passkeyMessage(error) });
			else set({ kind: "approved", requestId, code, approvedBy, tried: true, error: passkeyMessage(error) });
			return;
		}
		finish({ kind: "added" });
	}

	return {
		state: () => state,
		ask,
		create,
		/** Stops waiting. A registration under way can't be stopped (the browser's sheet is up): it ends with it, added or cancelled. */
		cancel() {
			if (state.kind === "registering") {
				if (live) live.dropped = true;
				return;
			}
			if (isRequestOpen(state)) finish({ kind: "cancelled" });
		},
		/** Coming back to an approved request whose page hasn't registered yet (it had no focus). */
		resume() {
			if (state.kind === "approved" && !state.tried && hasFocus()) void create();
		},
		/** Forgets how the last request went, so a view opened afresh doesn't show it. */
		clear() {
			if (!isRequestOpen(state) && state.kind !== "idle") set({ kind: "idle" });
		},
	};
}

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
 * which needs a fresh check (`ensureFresh`) and is refused for the last one. Below them, "Add a passkey for this device"
 * where the host takes requests from it (`canAsk`), and this device's request while it runs (`request`, shared with the
 * lock card; `showRequest` hears its changes). Closing the sheet stops a request still waiting, like Cancel: nothing
 * would show it on an unlocked page, and an open request holds off every check.
 * @param {{
 *   api: Api,
 *   ensureFresh: () => Promise<void>,
 *   confirm: (message: string) => boolean,
 *   request: ReturnType<typeof createPasskeyRequest>,
 *   canAsk: () => boolean,
 *   doc?: Document,
 * }} options
 */
export function createPasskeyList({ api, ensureFresh, confirm, request, canAsk, doc = document }) {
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
	const adding = el(doc, "div", "faceid-sheet-add");
	const addText = el(doc, "div", "faceid-sheet-add-text");
	const addCode = el(doc, "div", "faceid-code faceid-sheet-add-code");
	const addButton = /** @type {HTMLButtonElement} */ (el(doc, "button", "faceid-sheet-add-button"));
	addButton.type = "button";
	adding.append(addText, addCode, addButton);
	card.append(head, list, status, adding);
	sheet.append(card);
	doc.body.append(sheet);
	/** @type {RequestAction | null} */
	let addAction = null;

	function hide() {
		request.cancel();
		sheet.classList.remove("open");
	}

	close.addEventListener("click", hide);
	sheet.addEventListener("click", (event) => {
		if (event.target === sheet) hide();
	});
	addButton.addEventListener("click", () => {
		if (addAction) void request[addAction]();
	});

	function renderRequest() {
		const state = request.state();
		const view = requestView(state, "sheet");
		const offered = canAsk();
		adding.hidden = !offered && !isRequestOpen(state);
		addText.hidden = view.text === "";
		addText.textContent = view.text;
		addCode.hidden = view.code === null;
		addCode.textContent = view.code === null ? "" : spacedCode(view.code);
		addAction = view.action === "ask" && !offered ? null : view.action;
		addButton.hidden = addAction === null;
		addButton.textContent = addAction === null ? "" : REQUEST_BUTTONS[addAction];
	}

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
			request.clear();
			renderRequest();
			sheet.classList.add("open");
			void load();
		},
		close: hide,
		/** @param {PasskeyRequest} state */
		showRequest(state) {
			renderRequest();
			if (state.kind === "added" && sheet.classList.contains("open")) void load();
		},
	};
}
