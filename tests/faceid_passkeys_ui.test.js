import { describe, expect, test } from "bun:test";
import { describePasskey, passkeyMessage, shortPasskeyId, spacedCode } from "../public/app/core/passkeys.js";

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
