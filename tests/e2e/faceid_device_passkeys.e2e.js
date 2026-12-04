// A passkey per device, across two pages: a laptop whose passkey works (the host's first, unbound) and a second device
// whose browser can't use it (another Apple ID). The second device asks to add its own passkey and shows a code, the
// laptop sees the request in its banner and approves it with a check of its own, and the second device registers its
// passkey and unlocks. Real servers on 127.0.0.1 never install the guard (loopback needs no check), so each page drives
// the guard directly, with a fake authenticator; the host is a fake one in the test, shared by both pages.
import { expect, test } from "@playwright/test";

const WINDOWS = { freshForSeconds: 900, commandFreshForSeconds: 3600, sessionForSeconds: 14_400 };
const CODE = "482913";

test.beforeEach(({}, testInfo) => {
	test.skip(testInfo.project.name !== "chromium", "the guard's logic is browser independent");
});

/**
 * The host's side of it: passkeys (bound to a device or not), the devices' Face ID sessions, requests and challenges.
 * Each page calls it as its device, the way the mTLS proxy would name it. `deviceEnrollment: false` is a host that
 * takes no requests from these devices (no device cert, say).
 */
function fakeHost({ deviceEnrollment = true } = {}) {
	const state = {
		/** @type {{ id: string, device: string | null }[]} */
		passkeys: [{ id: "owner", device: null }],
		/** @type {Set<string>} devices with a Face ID session */
		sessions: new Set(["laptop"]),
		/** @type {Map<string, { device: string, state: string, approvedBy: string | null }>} */
		requests: new Map(),
		/** @type {Map<string, { kind: string, device: string, requestId?: string }>} */
		challenges: new Map(),
		approvals: 0,
	};
	let next = 0;
	const usable = (device) => state.passkeys.filter((key) => key.device === null || key.device === device);
	const fail = (status, error) => ({ status, body: { error } });

	/** @param {string} device @param {string} method @param {string} path @param {any} body */
	function handle(device, method, path, body) {
		const url = new URL(path, "https://pi.example.test");
		const route = `${method} ${url.pathname}`;
		if (route === "GET /api/faceid/status") {
			return {
				status: 200,
				body: {
					enrolled: true,
					credentialCount: state.passkeys.length,
					canRegister: false,
					deviceEnrollment,
					usableCount: usable(device).length,
					...WINDOWS,
					verifiedSecondsAgo: state.sessions.has(device) ? 0 : null,
				},
			};
		}
		if (route === "POST /api/faceid/enrollment") {
			const requestId = `request-${String((next += 1))}`;
			state.requests.set(requestId, { device, state: "pending", approvedBy: null });
			return { status: 200, body: { requestId, code: CODE, deviceName: device, expiresInSeconds: 300 } };
		}
		if (route === "GET /api/faceid/enrollment") {
			const request = state.requests.get(url.searchParams.get("id") ?? "");
			if (!request || request.device !== device) return fail(404, "passkey_request_not_found");
			return { status: 200, body: { state: request.state, code: CODE, expiresInSeconds: 200, approvedBy: request.approvedBy } };
		}
		if (route === "GET /api/faceid/approvals") {
			if (!state.sessions.has(device)) return fail(401, "Face ID verification required.");
			const pending = [...state.requests].filter(([, request]) => request.state === "pending" && request.device !== device);
			return {
				status: 200,
				body: { requests: pending.map(([requestId, request]) => ({ requestId, code: CODE, deviceName: request.device, browser: "Chrome on macOS", expiresInSeconds: 200 })) },
			};
		}
		if (route === "POST /api/faceid/approvals/deny") {
			const request = state.requests.get(body.requestId);
			if (!state.sessions.has(device)) return fail(401, "Face ID verification required.");
			if (!request || request.state !== "pending") return fail(400, "passkey_request_not_found");
			request.state = "denied";
			return { status: 200, body: { ok: true } };
		}
		if (route === "GET /api/faceid/passkeys") {
			return {
				status: 200,
				body: {
					passkeys: state.passkeys.map((key) => ({
						id: key.id,
						deviceName: key.device,
						bound: key.device !== null,
						thisDevice: key.device === device,
						approvedBy: key.device ? "laptop" : null,
						createdAt: "2026-03-01T12:00:00.000Z",
						lastUsedAt: "2026-03-01T12:00:00.000Z",
					})),
				},
			};
		}
		if (route === "POST /api/faceid/challenge") {
			const challengeId = `challenge-${String((next += 1))}`;
			if (body.kind === "enroll") {
				const request = state.requests.get(body.requestId);
				if (!request || request.device !== device) return fail(400, "passkey_request_not_found");
				if (request.state !== "approved") return fail(400, `passkey_request_${request.state}`);
				state.challenges.set(challengeId, { kind: "enroll", device, requestId: body.requestId });
				return { status: 200, body: { challengeId, kind: "enroll", options: { excludeCredentials: state.passkeys.map(({ id }) => ({ id })) } } };
			}
			if (body.kind === "approve") {
				if (!state.sessions.has(device)) return fail(401, "Face ID verification required.");
				const request = state.requests.get(body.requestId);
				if (!request) return fail(400, "passkey_request_not_found");
				if (request.device === device) return fail(400, "own_passkey_request");
			}
			const allowCredentials = usable(device).map(({ id }) => ({ id }));
			if (allowCredentials.length === 0) return fail(400, "faceid_no_passkey_for_device");
			state.challenges.set(challengeId, { kind: body.kind, device, requestId: body.requestId });
			return { status: 200, body: { challengeId, kind: body.kind, options: { allowCredentials } } };
		}
		if (route === "POST /api/faceid/verify") {
			const challenge = state.challenges.get(body.challengeId);
			state.challenges.delete(body.challengeId);
			if (!challenge || challenge.device !== device) return fail(400, "challenge_mismatch");
			if (challenge.kind === "enroll") {
				const request = state.requests.get(challenge.requestId ?? "");
				if (!request || request.state !== "approved") return fail(400, "passkey_request_used");
				request.state = "used";
				state.passkeys.push({ id: body.credential.id, device });
				state.sessions.add(device);
				return { status: 200, body: { ok: true, kind: "enroll" } };
			}
			if (!usable(device).some((key) => key.id === body.credential.id)) return fail(400, "credential_bound_to_another_device");
			if (challenge.kind === "approve") {
				const request = state.requests.get(challenge.requestId ?? "");
				if (!request || request.state !== "pending") return fail(400, "passkey_request_not_found");
				request.state = "approved";
				request.approvedBy = device;
				state.approvals += 1;
				return { status: 200, body: { ok: true, kind: "approve" } };
			}
			state.sessions.add(device);
			return { status: 200, body: { ok: true, kind: "authenticate" } };
		}
		return fail(404, `no fake route for ${route}`);
	}
	return { state, handle };
}

/**
 * A page for one device: the guard on a fake clock, its api the shared fake host, its authenticator holding `keys`.
 * @param {import("@playwright/test").Browser} browser @param {ReturnType<typeof fakeHost>} host
 */
async function devicePage(browser, host, { device, keys, touch = false }) {
	const context = await browser.newContext();
	await context.exposeBinding("__piHost", (_source, method, path, body) => host.handle(device, method, path, body));
	const page = await context.newPage();
	await page.goto("/health");
	await page.evaluate(
		async ({ keys: held, touch: onTouch }) => {
			const { installFaceIdGuard } = await import("/app/core/faceid.js");
			const t = { clock: 1_000_000_000, keys: held, prompts: 0, registrations: 0 };
			const call = async (method, path, body) => {
				const res = await /** @type {any} */ (window).__piHost(method, path, body);
				if (res.status >= 400) throw Object.assign(new Error(res.body.error), { status: res.status, body: res.body });
				return res.body;
			};
			const api = { getJson: (path) => call("GET", path), postJson: (path, body) => call("POST", path, body) };
			const webauthn = async () => ({
				startAuthentication: async ({ optionsJSON }) => {
					t.prompts += 1;
					const offered = (optionsJSON.allowCredentials ?? []).map((entry) => entry.id);
					const key = t.keys.find((id) => offered.includes(id));
					// no passkey this browser holds is on offer: the sheet only has "use a phone", which gets cancelled
					if (!key) throw new Error("The operation either timed out or was not allowed.");
					return { id: key };
				},
				startRegistration: async () => {
					t.registrations += 1;
					const id = `${location.port}-${String(t.registrations)}-key`;
					t.keys.push(id);
					return { id };
				},
			});
			const guard = installFaceIdGuard({
				api,
				webauthn,
				now: () => t.clock,
				hasFocus: () => true,
				touch: onTouch,
				sendTerminalLock: async () => undefined,
				approvalsIntervalMs: 150,
				confirmDialog: () => true,
			});
			Object.assign(window, { __faceid: t, __guard: guard });
			// whether the card ever opened, even for a moment
			new MutationObserver((records) => {
				const opened = (/** @type {string | null} */ classes) => (classes ?? "").split(" ").includes("open");
				if (records.some((record) => opened(record.oldValue) || opened(/** @type {Element} */ (record.target).className))) t.cardOpened = true;
			}).observe(/** @type {Element} */ (document.querySelector(".faceid-overlay")), { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
			void guard.start();
		},
		{ keys, touch },
	);
	return page;
}

/** @param {import("@playwright/test").Page} page */
const card = (page) =>
	page.evaluate(() => {
		const overlay = document.querySelector(".faceid-overlay");
		const shown = (selector) => {
			const node = /** @type {HTMLElement | null} */ (overlay?.querySelector(selector) ?? null);
			return node && !node.hidden ? node.textContent : null;
		};
		const t = /** @type {any} */ (window).__faceid;
		return {
			open: overlay?.classList.contains("open") ?? false,
			subtitle: shown(".faceid-subtitle"),
			button: shown(".faceid-button"),
			secondary: shown(".faceid-secondary"),
			prominent: overlay?.querySelector(".faceid-secondary")?.classList.contains("prominent") ?? false,
			code: shown(".faceid-code"),
			prompts: t.prompts,
			keys: t.keys,
		};
	});

/** The passkeys sheet: its rows, and this device's request below them. @param {import("@playwright/test").Page} page */
const sheet = (page) =>
	page.evaluate(() => {
		const root = document.querySelector(".faceid-sheet");
		const shown = (selector) => {
			const node = /** @type {HTMLElement | null} */ (root?.querySelector(selector) ?? null);
			return node && !node.hidden && !node.closest("[hidden]") ? node.textContent : null;
		};
		return {
			open: root?.classList.contains("open") ?? false,
			rows: [...(root?.querySelectorAll(".faceid-passkey-title") ?? [])].map((row) => row.textContent),
			text: shown(".faceid-sheet-add-text"),
			code: shown(".faceid-sheet-add-code"),
			button: shown(".faceid-sheet-add-button"),
			cardOpened: /** @type {any} */ (window).__faceid.cardOpened === true,
		};
	});

/** @param {import("@playwright/test").Page} page @param {number} minutes */
const later = (page, minutes) => page.evaluate((ms) => void (/** @type {any} */ (window).__faceid.clock += ms), minutes * 60_000);

/** Two unlocked devices whose browsers hold the host's first passkey: the laptop approves, the macbook asks from its sheet. */
async function unlockedPair(browser, host, { touch = false } = {}) {
	host.state.sessions.add("macbook");
	const laptop = await devicePage(browser, host, { device: "laptop", keys: ["owner"] });
	const macbook = await devicePage(browser, host, { device: "macbook", keys: ["owner"], touch });
	await expect.poll(() => card(macbook)).toMatchObject({ open: false });
	await macbook.evaluate(() => /** @type {any} */ (window).__guard.passkeys.open());
	await expect.poll(() => sheet(macbook)).toMatchObject({ open: true, rows: [expect.stringContaining("any device")], button: "Add a passkey for this device", text: null });
	return { laptop, macbook };
}

test("a device without a usable passkey asks for its own, another device approves it, and it registers and unlocks", async ({ browser }) => {
	const host = fakeHost();
	const laptop = await devicePage(browser, host, { device: "laptop", keys: ["owner"] });
	const second = await devicePage(browser, host, { device: "macbook", keys: [] });

	await expect.poll(() => card(laptop)).toMatchObject({ open: false });
	await expect.poll(() => card(second)).toMatchObject({ open: true, button: "Unlock", secondary: "Add a passkey for this device", prominent: false });

	// unlocking can't work here: the only passkey on offer isn't in this browser
	await second.locator(".faceid-button").click();
	await expect.poll(() => card(second)).toMatchObject({ open: true, button: "Try again", secondary: "Add a passkey for this device", prominent: true, prompts: 1 });

	await second.locator(".faceid-secondary").click();
	await expect.poll(() => card(second)).toMatchObject({ open: true, code: "482 913", button: "Cancel", secondary: null });
	expect((await card(second)).subtitle).toContain("Approve on a device you already use");

	const banner = laptop.locator(".faceid-approvals .faceid-approval");
	await expect(banner).toHaveCount(1);
	await expect(banner).toContainText("macbook wants a passkey of its own");
	await expect(banner).toContainText("Chrome on macOS · approve only if it shows 482 913");
	// the requester keeps waiting until the approval is in
	await second.waitForTimeout(500);
	expect(await card(second)).toMatchObject({ open: true, code: "482 913" });

	await banner.getByRole("button", { name: "Approve" }).click();
	await expect(banner).toHaveCount(0);
	expect(host.state.approvals).toBe(1);
	expect((await card(laptop)).prompts).toBe(1);

	await expect.poll(() => card(second), { timeout: 10_000 }).toMatchObject({ open: false, code: null });
	const registered = (await card(second)).keys;
	expect(registered).toHaveLength(1);
	expect(host.state.passkeys).toEqual([
		{ id: "owner", device: null },
		{ id: registered[0], device: "macbook" },
	]);

	// later, it unlocks with its own passkey
	host.state.sessions.delete("macbook");
	await second.evaluate(() => void (/** @type {any} */ (window).__faceid.clock += 20 * 60_000));
	await second.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect.poll(() => card(second)).toMatchObject({ open: true, button: "Unlock" });
	await second.locator(".faceid-button").click();
	await expect.poll(() => card(second)).toMatchObject({ open: false, prompts: 2 });

	// the laptop's list shows both passkeys and where each one works
	await laptop.evaluate(() => /** @type {any} */ (window).__guard.passkeys.open());
	const rows = laptop.locator(".faceid-sheet.open .faceid-passkey");
	await expect(rows).toHaveCount(2);
	await expect(rows.nth(0)).toContainText("any device");
	await expect(rows.nth(1)).toContainText("macbook");
	await expect(rows.nth(1)).toContainText("approved on laptop");
});

test("a denied request goes back to the lock, with asking again on offer", async ({ browser }) => {
	const host = fakeHost();
	const laptop = await devicePage(browser, host, { device: "laptop", keys: ["owner"] });
	const second = await devicePage(browser, host, { device: "macbook", keys: [] });
	await expect.poll(() => card(second)).toMatchObject({ open: true, secondary: "Add a passkey for this device" });
	await second.locator(".faceid-secondary").click();
	await expect.poll(() => card(second)).toMatchObject({ code: "482 913" });

	const banner = laptop.locator(".faceid-approvals .faceid-approval");
	await banner.getByRole("button", { name: "Deny" }).click();
	await expect(banner).toHaveCount(0);
	await expect.poll(() => card(second), { timeout: 10_000 }).toMatchObject({
		open: true,
		code: null,
		subtitle: "Denied on the other device.",
		button: "Try again",
		secondary: "Add a passkey for this device",
		prominent: true,
	});
	expect(host.state.passkeys).toHaveLength(1);
	expect((await card(laptop)).prompts).toBe(0);
});

test("an unlocked device adds a passkey of its own from the passkeys sheet, and that counts as a check", async ({ browser }) => {
	const host = fakeHost();
	const { laptop, macbook } = await unlockedPair(browser, host);

	await macbook.getByRole("button", { name: "Add a passkey for this device" }).click();
	await expect.poll(() => sheet(macbook)).toMatchObject({ code: "482 913", button: "Cancel" });
	expect((await sheet(macbook)).text).toContain("Approve on a device you already use: it shows macbook's request");

	const banner = laptop.locator(".faceid-approvals .faceid-approval");
	await expect(banner).toHaveCount(1);
	await expect(banner).toContainText("macbook wants a passkey of its own");
	await expect(macbook.locator(".faceid-approvals .faceid-approval")).toHaveCount(0);

	// the check the passkey grants is the newest: 10 minutes on, the window counts from it
	await later(macbook, 10);
	await banner.getByRole("button", { name: "Approve" }).click();
	await expect.poll(() => sheet(macbook), { timeout: 10_000 }).toMatchObject({
		open: true,
		rows: [expect.stringContaining("any device"), expect.stringContaining("macbook (this device)")],
		text: "Added a passkey for this device.",
		code: null,
		button: "Add a passkey for this device",
	});
	const { keys } = await card(macbook);
	expect(keys).toHaveLength(2);
	expect(host.state.passkeys).toEqual([
		{ id: "owner", device: null },
		{ id: keys[1], device: "macbook" },
	]);

	await later(macbook, 10);
	await macbook.evaluate(() => window.dispatchEvent(new Event("focus")));
	await macbook.waitForTimeout(300);
	expect(await card(macbook)).toMatchObject({ open: false, prompts: 0 });
	expect((await sheet(macbook)).cardOpened).toBe(false);

	// a sheet opened afresh doesn't show how the last request went
	await macbook.getByRole("button", { name: "Close" }).click();
	await macbook.evaluate(() => /** @type {any} */ (window).__guard.passkeys.open());
	await expect.poll(() => sheet(macbook)).toMatchObject({ open: true, text: null, button: "Add a passkey for this device" });
});

test("a request from the sheet that's denied says so, with Add back", async ({ browser }) => {
	const host = fakeHost();
	const { laptop, macbook } = await unlockedPair(browser, host);
	await macbook.getByRole("button", { name: "Add a passkey for this device" }).click();
	await expect.poll(() => sheet(macbook)).toMatchObject({ code: "482 913", button: "Cancel" });

	const banner = laptop.locator(".faceid-approvals .faceid-approval");
	await banner.getByRole("button", { name: "Deny" }).click();
	await expect.poll(() => sheet(macbook), { timeout: 10_000 }).toMatchObject({
		text: "Denied on the other device.",
		code: null,
		button: "Add a passkey for this device",
		cardOpened: false,
	});
	expect(host.state.passkeys).toHaveLength(1);
	expect(await card(macbook)).toMatchObject({ open: false, keys: ["owner"] });
});

test("closing the sheet stops a request still waiting for approval", async ({ browser }) => {
	const host = fakeHost();
	const { laptop, macbook } = await unlockedPair(browser, host);
	await macbook.getByRole("button", { name: "Add a passkey for this device" }).click();
	await expect.poll(() => sheet(macbook)).toMatchObject({ code: "482 913" });
	await macbook.getByRole("button", { name: "Close" }).click();
	await expect.poll(() => sheet(macbook)).toMatchObject({ open: false, code: null });

	// the approval comes too late: nothing registers
	await laptop.locator(".faceid-approvals .faceid-approval").getByRole("button", { name: "Approve" }).click();
	await macbook.waitForTimeout(2_500);
	expect(host.state.passkeys).toHaveLength(1);
	expect(await card(macbook)).toMatchObject({ open: false, keys: ["owner"] });
});

test("no Add in the sheet where the host takes no requests from this device", async ({ browser }) => {
	const host = fakeHost({ deviceEnrollment: false });
	host.state.sessions.add("macbook");
	const macbook = await devicePage(browser, host, { device: "macbook", keys: ["owner"] });
	await expect.poll(() => card(macbook)).toMatchObject({ open: false });
	await macbook.evaluate(() => /** @type {any} */ (window).__guard.passkeys.open());
	await expect.poll(() => sheet(macbook)).toMatchObject({ open: true, rows: [expect.stringContaining("any device")], button: null, text: null });
});

test("a page that locks while the sheet's request waits shows it on the card, and registering unlocks it", async ({ browser }) => {
	const host = fakeHost();
	const { laptop, macbook } = await unlockedPair(browser, host);
	await macbook.getByRole("button", { name: "Add a passkey for this device" }).click();
	await expect.poll(() => sheet(macbook)).toMatchObject({ code: "482 913" });

	await macbook.evaluate(() => window.dispatchEvent(new CustomEvent("pi-web-faceid-required", { detail: { message: "Fresh Face ID verification required." } })));
	await expect.poll(() => card(macbook)).toMatchObject({ open: true, code: "482 913", button: "Cancel", secondary: null, prompts: 0 });
	expect((await card(macbook)).subtitle).toContain("Approve on a device you already use");

	await laptop.locator(".faceid-approvals .faceid-approval").getByRole("button", { name: "Approve" }).click();
	await expect.poll(() => card(macbook), { timeout: 10_000 }).toMatchObject({ open: false, code: null, prompts: 0 });
	expect(host.state.passkeys).toHaveLength(2);
	await expect.poll(() => sheet(macbook)).toMatchObject({ text: "Added a passkey for this device.", rows: [expect.any(String), expect.stringContaining("macbook (this device)")] });
});

test("a phone that asked from the sheet and went away is uncovered on its way back, and the request carries on", async ({ browser }) => {
	const host = fakeHost();
	const { laptop, macbook: phone } = await unlockedPair(browser, host, { touch: true });
	await phone.getByRole("button", { name: "Add a passkey for this device" }).click();
	await expect.poll(() => sheet(phone)).toMatchObject({ code: "482 913" });

	// away, the cover shows the request rather than the session
	await phone.evaluate(() => window.dispatchEvent(new Event("blur")));
	await expect.poll(() => card(phone)).toMatchObject({ open: true, code: "482 913", button: "Cancel" });
	await phone.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect.poll(() => card(phone)).toMatchObject({ open: false });
	expect(await sheet(phone)).toMatchObject({ open: true, code: "482 913", button: "Cancel" });

	await laptop.locator(".faceid-approvals .faceid-approval").getByRole("button", { name: "Approve" }).click();
	await expect.poll(() => sheet(phone), { timeout: 10_000 }).toMatchObject({ text: "Added a passkey for this device.", code: null });
	expect(await card(phone)).toMatchObject({ open: false, prompts: 0 });
	expect(host.state.passkeys).toHaveLength(2);
});
