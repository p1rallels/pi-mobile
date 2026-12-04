import { describe, expect, test } from "bun:test";
import {
	createPasskeyRequest,
	describePasskey,
	isRequestOpen,
	passkeyMessage,
	pollOutcome,
	REQUEST_BUTTONS,
	requestView,
	shortPasskeyId,
	spacedCode,
} from "../public/app/core/passkeys.js";

describe("passkey ui wording", () => {
	test("the host's refusals read as sentences; anything else passes through", () => {
		expect(passkeyMessage(new Error("last_passkey"))).toBe("That's the host's last passkey: add another before removing it.");
		expect(passkeyMessage(new Error("own_passkey_request"))).toContain("another device");
		expect(passkeyMessage(new Error("Face ID verification required."))).toBe("Face ID verification required.");
		expect(passkeyMessage(new Error(""))).toBe("Something went wrong.");
		expect(passkeyMessage("passkey_request_denied")).toBe("The request was denied.");
	});

	test("codes are spaced, ids shortened", () => {
		expect(spacedCode("482913")).toBe("482 913");
		expect(spacedCode("48291")).toBe("48291");
		expect(shortPasskeyId("AbCdEfGhIjKlMnOp")).toBe("AbCd…MnOp");
		expect(shortPasskeyId("short")).toBe("short");
	});

	test("a passkey line says where it works and who approved it", () => {
		const base = { id: "AbCdEfGhIjKlMnOp", createdAt: "2026-03-01T12:00:00.000Z", lastUsedAt: "2026-03-02T12:00:00.000Z" };
		expect(describePasskey({ ...base, deviceName: null, bound: false, thisDevice: false, approvedBy: null }).title).toBe("AbCd…MnOp · any device");
		const bound = describePasskey({ ...base, deviceName: "phone", bound: true, thisDevice: true, approvedBy: "laptop" });
		expect(bound.title).toBe("AbCd…MnOp · phone (this device)");
		expect(bound.meta).toContain("approved on laptop");
		expect(describePasskey({ ...base, createdAt: "nope", deviceName: null, bound: false, thisDevice: false, approvedBy: null }).meta).toStartWith("added —");
	});
});

describe("this device's request to add a passkey", () => {
	const waiting = { kind: "waiting", requestId: "r1", code: "482913", deviceName: "macbook" };
	const approved = { kind: "approved", requestId: "r1", code: "482913", approvedBy: "laptop", tried: false, error: null };

	test("each step reads the same on the card and the sheet, but only the card says registering unlocks", () => {
		expect(requestView({ kind: "asking" }, "sheet")).toEqual({ text: "Asking the host…", code: null, action: null });
		expect(requestView(waiting, "sheet")).toEqual({
			text: "Approve on a device you already use: it shows macbook's request with this code.",
			code: "482913",
			action: "cancel",
		});
		expect(requestView(waiting, "card")).toEqual(requestView(waiting, "sheet"));
		expect(requestView(approved, "card")).toEqual({ text: "Approved on laptop. Create this device's passkey to unlock.", code: "482913", action: "create" });
		expect(requestView(approved, "sheet").text).toBe("Approved on laptop. Create this device's passkey.");
		expect(requestView({ ...approved, tried: true, error: "The operation either timed out or was not allowed." }, "sheet")).toMatchObject({
			text: "The operation either timed out or was not allowed.",
			action: "create",
		});
		expect(requestView({ kind: "registering", requestId: "r1", code: "482913", approvedBy: "laptop" }, "card")).toEqual({
			text: "Creating this device's passkey…",
			code: "482913",
			action: null,
		});
	});

	test("once it's over the sheet offers asking again", () => {
		expect(requestView({ kind: "ended", message: "Denied on the other device." }, "sheet")).toEqual({ text: "Denied on the other device.", code: null, action: "ask" });
		expect(requestView({ kind: "added" }, "sheet")).toEqual({ text: "Added a passkey for this device.", code: null, action: "ask" });
		for (const kind of ["idle", "cancelled"]) expect(requestView({ kind }, "sheet")).toEqual({ text: "", code: null, action: "ask" });
		expect(REQUEST_BUTTONS.ask).toBe("Add a passkey for this device");
	});

	test("it's open from asking until it's added or over", () => {
		const open = ["asking", "waiting", "approved", "registering"];
		for (const kind of [...open, "idle", "ended", "added", "cancelled"]) expect(isRequestOpen({ kind })).toBe(open.includes(kind));
	});

	test("the host's answer while it waits: keep waiting, register, or it's over", () => {
		expect(pollOutcome({ state: "pending" })).toEqual({ kind: "pending" });
		expect(pollOutcome({ state: "approved", approvedBy: "iPhone" })).toEqual({ kind: "approved", approvedBy: "iPhone" });
		expect(pollOutcome({ state: "approved" })).toEqual({ kind: "approved", approvedBy: "another device" });
		expect(pollOutcome({ state: "denied" })).toEqual({ kind: "ended", message: "Denied on the other device." });
		expect(pollOutcome({ state: "expired" })).toEqual({ kind: "ended", message: "The request ran out. Ask again." });
		expect(pollOutcome(null).kind).toBe("ended");
	});

	/** A request against a host that approves on the first poll, with a registration the test settles. */
	function approvingRequest() {
		const states = [];
		let settle = { resolve: () => {}, reject: (_error) => {} };
		const api = {
			getJson: async () => ({ state: "approved", approvedBy: "laptop" }),
			postJson: async (path) => (path === "/api/faceid/enrollment" ? { requestId: "r1", code: "482913", deviceName: "macbook" } : { challengeId: "c1", options: {} }),
		};
		const request = createPasskeyRequest({
			api,
			webauthn: async () => ({ startRegistration: () => new Promise((resolve, reject) => (settle = { resolve, reject })) }),
			ceremony: (run) => run(),
			hasFocus: () => true,
			onChange: (state) => states.push(state.kind),
			pollMs: 1,
		});
		return { request, states, settle: () => settle };
	}

	const until = async (check) => {
		for (let i = 0; i < 100 && !check(); i += 1) await Bun.sleep(5);
		expect(check()).toBe(true);
	};

	test("approved with focus, it registers by itself and is added", async () => {
		const { request, states, settle } = approvingRequest();
		void request.ask();
		await until(() => request.state().kind === "registering");
		settle().resolve({ id: "new-key" });
		await until(() => request.state().kind === "added");
		expect(states).toEqual(["asking", "waiting", "approved", "registering", "added"]);
	});

	test("a registration that doesn't go through offers a retry, unless it was cancelled meanwhile", async () => {
		const first = approvingRequest();
		void first.request.ask();
		await until(() => first.request.state().kind === "registering");
		first.settle().reject(new Error("The operation either timed out or was not allowed."));
		await until(() => first.request.state().kind === "approved");
		expect(first.request.state()).toMatchObject({ tried: true, error: "The operation either timed out or was not allowed." });

		const second = approvingRequest();
		void second.request.ask();
		await until(() => second.request.state().kind === "registering");
		second.request.cancel();
		expect(second.request.state().kind).toBe("registering");
		second.settle().reject(new Error("The operation either timed out or was not allowed."));
		await until(() => second.request.state().kind === "cancelled");
	});
});
