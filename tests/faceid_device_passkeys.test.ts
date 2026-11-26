// A passkey per device: a device with a cert asks to add its own, a device that passes Face ID approves it with a check
// of its own made for that request, and the new passkey is bound to the asking device's cert. The pure rules first, then
// the service with a fake clock (expiry), then a secure-mode server behind a stand-in for the mTLS proxy (the
// fingerprint header), with signed browser cookies and real WebAuthn ceremonies from dummy passkeys.
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deviceName, isDeviceGone, saveDeviceRegistry, type DeviceRecord } from "../src/device-registry.ts";
import {
	authenticationRefusal,
	FaceIdService,
	passkeyView,
	removalRefusal,
	usableBy,
	withoutGoneDevices,
	type ChallengeBinding,
	type StoredCredential,
} from "../src/faceid.ts";
import {
	approvalRefusal,
	approvalsFor,
	browserSummary,
	enrollmentRefusal,
	MAX_OPEN_PASSKEY_REQUESTS,
	noPasskeyRequests,
	openRequest,
	PASSKEY_REQUEST_TTL_MS,
	PASSKEY_REQUEST_WINDOW_MS,
	PASSKEY_REQUESTS_PER_DEVICE,
	requesterView,
	withRequest,
	type PasskeyRequest,
	type PasskeyRequester,
	type PasskeyRequests,
} from "../src/passkey-requests.ts";
import { createCookieSigner } from "../src/signed-cookies.ts";
import { assertion, passkey, registration, type Passkey } from "./support/passkey.ts";
import { sandboxServerEnv } from "./support/sandbox_env.js";

const RP = "pi.example.test";
const HOST = `${RP}:8443`;
const ORIGIN = `https://${HOST}`;
const CERT_HEADER = "x-pi-web-client-cert-fingerprint";
const DEVICES = { laptop: "aa".repeat(32), phone: "bb".repeat(32), tablet: "cc".repeat(32) } as const;
type DeviceName = keyof typeof DEVICES;
const IPHONE_SAFARI =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

const tempDirs: string[] = [];
const procs: Bun.Subprocess[] = [];

afterEach(async () => {
	setSystemTime();
	for (const proc of procs.splice(0)) {
		proc.kill();
		await proc.exited.catch(() => undefined);
	}
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(await realpath(tmpdir()), "pi-web-device-passkeys-"));
	tempDirs.push(dir);
	return dir;
}

const errorOf = (promise: Promise<unknown>): Promise<string> =>
	promise.then(
		() => "accepted",
		(error: unknown) => (error instanceof Error ? error.message : String(error)),
	);

// ── the pure rules ─────────────────────────────────────────────────────────────────────────────────────────────────

const requester = (device: DeviceName, clientId = `${device}-browser`): PasskeyRequester => ({
	rpId: RP,
	origin: ORIGIN,
	clientId,
	device: DEVICES[device],
	deviceName: device,
	browser: "Safari on iPhone",
});

function opened(requests: PasskeyRequests, who: PasskeyRequester, now: number, id = `r-${who.device.slice(0, 2)}-${String(now)}`) {
	const result = openRequest(requests, who, now, { id, code: "123456" });
	if ("refusal" in result) throw new Error(result.refusal);
	return result;
}

const credential = (id: string, device?: DeviceName): StoredCredential => ({
	id,
	publicKey: "pk",
	counter: 0,
	createdAt: "2026-01-01T00:00:00.000Z",
	lastUsedAt: "2026-01-01T00:00:00.000Z",
	...(device ? { device: DEVICES[device], deviceName: device } : {}),
});

describe("passkey request rules", () => {
	const t0 = 1_000_000;

	test("a device has one request at a time: a new one replaces the old", () => {
		const first = opened(noPasskeyRequests(), requester("phone"), t0, "first");
		const other = opened(first.requests, requester("tablet"), t0 + 1, "tablet");
		const second = opened(other.requests, requester("phone", "phone-chrome"), t0 + 2, "second");
		expect([...second.requests.byId.keys()].sort()).toEqual(["second", "tablet"]);
		expect(second.request).toMatchObject({ state: "pending", code: "123456", expiresAt: t0 + 2 + PASSKEY_REQUEST_TTL_MS, approvedBy: null });
	});

	test("a device opens five requests a window, replaced ones included; the window slides", () => {
		let requests = noPasskeyRequests();
		for (let i = 0; i < PASSKEY_REQUESTS_PER_DEVICE; i += 1) requests = opened(requests, requester("phone"), t0 + i).requests;
		expect(openRequest(requests, requester("phone"), t0 + 10)).toEqual({ refusal: "too_many_passkey_requests" });
		expect("request" in openRequest(requests, requester("tablet"), t0 + 10)).toBe(true);
		expect("request" in openRequest(requests, requester("phone"), t0 + PASSKEY_REQUEST_WINDOW_MS)).toBe(true);
	});

	test("open requests across every device are capped", () => {
		let requests = noPasskeyRequests();
		for (let i = 0; i < MAX_OPEN_PASSKEY_REQUESTS; i += 1) {
			requests = opened(requests, { ...requester("phone"), device: i.toString(16).padStart(64, "0") }, t0, `r${String(i)}`).requests;
		}
		expect(openRequest(requests, requester("phone"), t0)).toEqual({ refusal: "too_many_open_passkey_requests" });
		// a denied one no longer counts
		const [someone] = [...requests.byId.values()];
		const denied = withRequest(requests, { ...someone!, state: "denied" });
		expect("request" in openRequest(denied, requester("phone"), t0)).toBe(true);
		// expired ones neither
		expect("request" in openRequest(requests, requester("phone"), t0 + PASSKEY_REQUEST_TTL_MS)).toBe(true);
	});

	test("approving: another device on the same RP, a pending and live request", () => {
		const { request } = opened(noPasskeyRequests(), requester("phone"), t0);
		const laptop = { rpId: RP, device: DEVICES.laptop };
		expect(approvalRefusal(request, laptop, t0 + 1)).toBeNull();
		expect(approvalRefusal(request, { rpId: RP, device: DEVICES.phone }, t0 + 1)).toBe("own_passkey_request");
		expect(approvalRefusal(request, { rpId: RP, device: null }, t0 + 1)).toBe("passkey_request_needs_device");
		expect(approvalRefusal(request, { ...laptop, rpId: "localhost" }, t0 + 1)).toBe("passkey_request_not_found");
		expect(approvalRefusal(undefined, laptop, t0 + 1)).toBe("passkey_request_not_found");
		expect(approvalRefusal(request, laptop, request.expiresAt)).toBe("passkey_request_expired");
		expect(approvalRefusal({ ...request, state: "denied" }, laptop, t0 + 1)).toBe("passkey_request_denied");
		expect(approvalRefusal({ ...request, state: "used" }, laptop, t0 + 1)).toBe("passkey_request_used");
		expect(approvalRefusal({ ...request, state: "approved" }, laptop, t0 + 1)).toBe("passkey_request_approved");
	});

	test("registering: the requesting browser and device, approved, live, unused", () => {
		const { request } = opened(noPasskeyRequests(), requester("phone"), t0);
		const approved: PasskeyRequest = { ...request, state: "approved", approvedBy: { device: DEVICES.laptop, deviceName: "laptop", credentialId: "c", at: t0 } };
		const asker: ChallengeBinding = { rpId: RP, origin: ORIGIN, clientId: "phone-browser", device: DEVICES.phone };
		expect(enrollmentRefusal(approved, asker, t0 + 1)).toBeNull();
		expect(enrollmentRefusal(request, asker, t0 + 1)).toBe("passkey_request_pending");
		expect(enrollmentRefusal(approved, asker, approved.expiresAt)).toBe("passkey_request_expired");
		expect(enrollmentRefusal({ ...approved, state: "used" }, asker, t0 + 1)).toBe("passkey_request_used");
		expect(enrollmentRefusal({ ...approved, state: "denied" }, asker, t0 + 1)).toBe("passkey_request_denied");
		for (const change of [{ clientId: "phone-chrome" }, { device: DEVICES.laptop }, { origin: "https://pi.example.test" }, { rpId: "localhost" }]) {
			expect(enrollmentRefusal(approved, { ...asker, ...change }, t0 + 1)).toBe("passkey_request_not_found");
		}
	});

	test("only the requesting browser and device read the request; approvers see other devices' pending ones", () => {
		const phone = opened(noPasskeyRequests(), requester("phone"), t0, "phone");
		const tablet = opened(phone.requests, requester("tablet"), t0 + 1, "tablet");
		const own = { rpId: RP, clientId: "phone-browser", device: DEVICES.phone };
		expect(requesterView(phone.request, own, t0 + 1_000)).toEqual({ state: "pending", code: "123456", expiresInSeconds: 299, approvedBy: null });
		expect(requesterView(phone.request, { ...own, clientId: "phone-chrome" }, t0)).toBeNull();
		expect(requesterView(phone.request, { ...own, device: DEVICES.laptop }, t0)).toBeNull();
		expect(requesterView(phone.request, own, phone.request.expiresAt)?.state).toBe("expired");

		expect(approvalsFor(tablet.requests, { rpId: RP, device: DEVICES.laptop }, t0 + 2).map((view) => view.requestId)).toEqual(["phone", "tablet"]);
		expect(approvalsFor(tablet.requests, { rpId: RP, device: DEVICES.phone }, t0 + 2).map((view) => view.requestId)).toEqual(["tablet"]);
		expect(approvalsFor(tablet.requests, { rpId: "localhost", device: DEVICES.laptop }, t0 + 2)).toEqual([]);
	});

	test("the browser summary names the browser and the system", () => {
		expect(browserSummary(IPHONE_SAFARI)).toBe("Safari on iPhone");
		expect(browserSummary("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")).toBe(
			"Chrome on macOS",
		);
		expect(browserSummary("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1")).toBe(
			"Chrome on iPhone",
		);
		expect(browserSummary("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 Edg/126.0")).toBe(
			"Edge on Windows",
		);
		expect(browserSummary("Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0")).toBe("Firefox on Linux");
		expect(browserSummary(null)).toBe("A browser");
	});
});

describe("bound passkey rules", () => {
	const unbound = credential("any");
	const phones = credential("phones", "phone");

	test("a bound passkey is usable from its device only; an unbound one from any", () => {
		expect(usableBy(unbound, null)).toBe(true);
		expect(usableBy(unbound, DEVICES.laptop)).toBe(true);
		expect(usableBy(phones, DEVICES.phone)).toBe(true);
		expect(usableBy(phones, DEVICES.laptop)).toBe(false);
		expect(usableBy(phones, null)).toBe(false);
		expect(authenticationRefusal([phones], DEVICES.laptop)).toBe("faceid_no_passkey_for_device");
		expect(authenticationRefusal([phones, unbound], DEVICES.laptop)).toBeNull();
		expect(authenticationRefusal([], DEVICES.laptop)).toBe("faceid_not_enrolled");
	});

	test("passkeys of gone devices drop out, but never the RP's last ones", () => {
		const gone = (device: string) => device === DEVICES.phone;
		expect(withoutGoneDevices([unbound, phones], gone)).toEqual([unbound]);
		expect(withoutGoneDevices([phones], gone)).toEqual([phones]);
		expect(withoutGoneDevices([unbound, phones], () => false)).toEqual([unbound, phones]);
	});

	test("removal: one that's there, never the last", () => {
		expect(removalRefusal([unbound, phones], "phones")).toBeNull();
		expect(removalRefusal([unbound, phones], "nope")).toBe("passkey_not_found");
		expect(removalRefusal([unbound], "any")).toBe("last_passkey");
	});

	test("the list names a passkey's device, or any device", () => {
		expect(passkeyView(unbound, DEVICES.phone)).toMatchObject({ id: "any", deviceName: null, bound: false, thisDevice: false, approvedBy: null });
		expect(passkeyView(phones, DEVICES.phone)).toMatchObject({ deviceName: "phone", bound: true, thisDevice: true });
		expect(passkeyView(phones, DEVICES.laptop)).toMatchObject({ deviceName: "phone", thisDevice: false });
	});

	test("the registry is done with revoked and replaced devices, not expired ones", () => {
		const record = (name: string, fingerprintSha256: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({
			name,
			platform: "macos",
			fingerprintSha256,
			serial: name,
			issuedAt: "2025-01-01T00:00:00.000Z",
			expiresAt: "2099-01-01T00:00:00.000Z",
			revokedAt: null,
			...extra,
		});
		const registry = {
			version: 1 as const,
			devices: [record("laptop", DEVICES.laptop), record("phone", DEVICES.phone, { revokedAt: "2026-01-01T00:00:00.000Z" }), record("old", DEVICES.tablet, { expiresAt: "2020-01-01T00:00:00.000Z" })],
		};
		expect(isDeviceGone(registry, DEVICES.laptop)).toBe(false);
		expect(isDeviceGone(registry, DEVICES.phone)).toBe(true);
		expect(isDeviceGone(registry, DEVICES.tablet)).toBe(false);
		expect(isDeviceGone(registry, "dd".repeat(32))).toBe(true);
		expect(deviceName(registry, DEVICES.laptop.toUpperCase())).toBe("laptop");
		expect(deviceName(registry, "dd".repeat(32))).toBeNull();
	});
});

// ── the service, with a fake clock ─────────────────────────────────────────────────────────────────────────────────

const binding = (device: DeviceName, clientId = `${device}-browser`): ChallengeBinding => ({ rpId: RP, origin: ORIGIN, clientId, device: DEVICES[device] });

async function service() {
	const faceId = new FaceIdService(join(await tempDir(), "faceid-credentials.json"));
	const ceremony = async (kind: "register" | "authenticate" | "approve" | "enroll", by: ChallengeBinding, key: Passkey, requestId = "") => {
		const purpose =
			kind === "approve" ? { kind, requestId, approverName: "laptop" } : kind === "enroll" ? { kind, requestId } : { kind };
		const { challengeId, options } = await faceId.createChallenge(purpose, by.rpId, by.origin, `device:${by.device ?? "none"}`, by);
		const answer = kind === "register" || kind === "enroll" ? registration(key, options.challenge, RP, ORIGIN) : assertion(key, options.challenge, RP, ORIGIN);
		return faceId.verify(challengeId, answer, by);
	};
	const ask = (device: DeviceName) => faceId.openPasskeyRequest({ ...binding(device), device: DEVICES[device], deviceName: device, browser: "Safari on iPhone" });
	return { faceId, ceremony, ask };
}

describe("passkey requests run out", () => {
	test("an approved request that ran out registers nothing; one still live does", async () => {
		const t0 = Date.parse("2026-03-01T12:00:00.000Z");
		setSystemTime(new Date(t0));
		const { faceId, ceremony, ask } = await service();
		const owner = passkey();
		const phoneKey = passkey();
		await ceremony("register", binding("laptop"), owner);

		const late = await ask("phone");
		await ceremony("approve", binding("laptop"), owner, late.id);
		setSystemTime(new Date(t0 + PASSKEY_REQUEST_TTL_MS + 1));
		expect(await errorOf(ceremony("enroll", binding("phone"), phoneKey, late.id))).toBe("passkey_request_not_found");
		expect(faceId.passkeyRequestFor(late.id, binding("phone"))).toBeNull();

		const pending = await ask("phone");
		setSystemTime(new Date(t0 + 2 * PASSKEY_REQUEST_TTL_MS + 2));
		expect(await errorOf(ceremony("approve", binding("laptop"), owner, pending.id))).toBe("passkey_request_not_found");

		const live = await ask("phone");
		expect(await ceremony("approve", binding("laptop"), owner, live.id)).toEqual({ ok: true, kind: "approve" });
		setSystemTime(new Date(t0 + 3 * PASSKEY_REQUEST_TTL_MS));
		expect(await ceremony("enroll", binding("phone"), phoneKey, live.id)).toEqual({ ok: true, kind: "enroll" });
		expect(await faceId.status(RP)).toEqual({ enrolled: true, credentialCount: 2 });
	});

	test("a request denied or replaced while its approval was being checked stays unapproved", async () => {
		const { faceId, ceremony, ask } = await service();
		const owner = passkey();
		await ceremony("register", binding("laptop"), owner);
		const request = await ask("phone");
		const { challengeId, options } = await faceId.createChallenge(
			{ kind: "approve", requestId: request.id, approverName: "laptop" },
			RP,
			ORIGIN,
			"device:laptop",
			binding("laptop"),
		);
		faceId.denyPasskeyRequest(request.id, { rpId: RP, device: DEVICES.laptop });
		expect(await errorOf(faceId.verify(challengeId, assertion(owner, options.challenge, RP, ORIGIN), binding("laptop")))).toBe("passkey_request_denied");
		expect(faceId.passkeyRequestFor(request.id, binding("phone"))?.state).toBe("denied");
	});

	test("two registrations on one approval: the first lands, the second is refused", async () => {
		const { faceId, ceremony, ask } = await service();
		const owner = passkey();
		const keys = [passkey(), passkey()] as const;
		await ceremony("register", binding("laptop"), owner);
		const request = await ask("phone");
		await ceremony("approve", binding("laptop"), owner, request.id);
		const issue = () => faceId.createChallenge({ kind: "enroll", requestId: request.id }, RP, ORIGIN, "device:phone", binding("phone"));
		const [first, second] = await Promise.all([issue(), issue()]);
		const outcomes = await Promise.all([
			errorOf(faceId.verify(first.challengeId, registration(keys[0], first.options.challenge, RP, ORIGIN), binding("phone"))),
			errorOf(faceId.verify(second.challengeId, registration(keys[1], second.options.challenge, RP, ORIGIN), binding("phone"))),
		]);
		expect(outcomes).toEqual(["accepted", "passkey_request_used"]);
		expect(await faceId.status(RP)).toEqual({ enrolled: true, credentialCount: 2 });
	});
});

// ── over http, in secure mode ──────────────────────────────────────────────────────────────────────────────────────

const cookieKey = Buffer.alloc(32, 0x5a);
const signer = createCookieSigner(cookieKey);

async function freePort(): Promise<number> {
	const probe = Bun.serve({ port: 0, fetch: () => new Response("ok") });
	const port = probe.port;
	probe.stop(true);
	if (port === undefined) throw new Error("failed to allocate a port");
	return port;
}

const deviceRecord = (name: DeviceName, revokedAt: string | null = null): DeviceRecord => ({
	name,
	platform: "macos",
	fingerprintSha256: DEVICES[name],
	serial: name,
	issuedAt: "2026-01-01T00:00:00.000Z",
	expiresAt: "2099-01-01T00:00:00.000Z",
	revokedAt,
});

interface Browser {
	clientId: string;
	device: DeviceName;
	/** the Face ID cookie, once it passed a check */
	face: string;
	userAgent?: string;
}

interface Reply {
	status: number;
	body: Record<string, unknown>;
	face: string;
}

/** A pi-web server in secure mode (or not) with three devices, and requests the way the mTLS proxy hands them on. */
async function startServer({ secure = true } = {}) {
	const root = await tempDir();
	const home = join(root, "home");
	await mkdir(home, { recursive: true, mode: 0o700 });
	await writeFile(join(home, "cookie-key"), cookieKey, { mode: 0o600 });
	const registryPath = join(home, "devices.json");
	await saveDeviceRegistry(registryPath, { version: 1, devices: (Object.keys(DEVICES) as DeviceName[]).map((name) => deviceRecord(name)) });
	const port = await freePort();
	const proc = Bun.spawn({
		cmd: [process.execPath, "src/server.ts"],
		stdin: "ignore",
		stdout: "ignore",
		stderr: "ignore",
		env: sandboxServerEnv(root, {
			PI_WEB_PORT: String(port),
			PI_WEB_TRUST_PROXY: "1",
			...(secure ? { PI_WEB_SECURE_MODE: "1", PI_WEB_DEVICE_REGISTRY: registryPath } : {}),
			PI_WEB_ALLOWED_ORIGINS: ORIGIN,
			PI_WEB_TERMINALS: "off",
		}),
	});
	procs.push(proc);
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		const healthy = await fetch(`http://127.0.0.1:${String(port)}/health`, { signal: AbortSignal.timeout(1_000) }).then(
			(res) => res.ok,
			() => false,
		);
		if (healthy) break;
		await Bun.sleep(50);
	}

	const clientCookie = (b: Browser) =>
		`pi_web_client=${signer.sign({ kind: "client", clientId: b.clientId, dev: secure ? DEVICES[b.device] : null, exp: Date.now() + 86_400_000 })}`;

	const call = async (b: Browser, path: string, body?: unknown): Promise<Reply> => {
		const res = await fetch(`http://127.0.0.1:${String(port)}${path}`, {
			method: body === undefined ? "GET" : "POST",
			signal: AbortSignal.timeout(5_000),
			headers: {
				host: HOST,
				origin: ORIGIN,
				"x-forwarded-proto": "https",
				"content-type": "application/json",
				[CERT_HEADER]: DEVICES[b.device],
				cookie: [clientCookie(b), b.face].filter(Boolean).join("; "),
				...(b.userAgent ? { "user-agent": b.userAgent } : {}),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		const setCookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
		return { status: res.status, body: (await res.json()) as Record<string, unknown>, face: setCookie.startsWith("pi_web_faceid=") ? setCookie : "" };
	};

	type Sign = (key: Passkey, challenge: string, rpId: string, origin: string) => unknown;
	/** Asks for a challenge and, when one's issued, answers it with the passkey: the challenge's refusal or the verify's reply. */
	const ceremony = async (b: Browser, ask: Record<string, unknown>, key: Passkey, sign: Sign): Promise<Reply & { options?: Record<string, unknown> }> => {
		const issued = await call(b, "/api/faceid/challenge", ask);
		if (issued.status !== 200) return issued;
		const options = issued.body.options as { challenge: string };
		const verified = await call(b, "/api/faceid/verify", { challengeId: issued.body.challengeId, credential: sign(key, options.challenge, RP, ORIGIN) });
		return { ...verified, options };
	};

	const browser = (device: DeviceName, clientId = `${device}-browser`, userAgent?: string): Browser => ({ clientId, device, face: "", userAgent });
	const unlock = async (b: Browser, key: Passkey): Promise<Browser> => {
		const res = await ceremony(b, { kind: "authenticate" }, key, assertion);
		expect([res.status, res.body.error]).toEqual([200, undefined]);
		return { ...b, face: res.face };
	};
	const firstUse = async (b: Browser, key: Passkey): Promise<Browser> => {
		const res = await ceremony(b, { kind: "register" }, key, registration);
		expect(res.status).toBe(200);
		return unlock(b, key);
	};
	const ask = async (b: Browser) => {
		const res = await call(b, "/api/faceid/enrollment", {});
		expect([res.status, res.body.error]).toEqual([200, undefined]);
		return res.body as { requestId: string; code: string; deviceName: string; expiresInSeconds: number };
	};
	const poll = (b: Browser, requestId: string) => call(b, `/api/faceid/enrollment?id=${encodeURIComponent(requestId)}`);
	const approve = (b: Browser, key: Passkey, requestId: string) => ceremony(b, { kind: "approve", requestId }, key, assertion);
	const enroll = (b: Browser, key: Passkey, requestId: string) => ceremony(b, { kind: "enroll", requestId }, key, registration);
	/** A Face ID cookie for a check this browser passed `ago` ms back. */
	const checkedAgo = (b: Browser, ago: number): Browser => {
		const verifiedAt = Date.now() - ago;
		const token = signer.sign({ kind: "faceid", clientId: b.clientId, dev: DEVICES[b.device], rpId: RP, verifiedAt, exp: verifiedAt + 4 * 3_600_000, jti: `jti-${b.clientId}` });
		return { ...b, face: `pi_web_faceid=${token}` };
	};
	const store = async () =>
		JSON.parse(await readFile(join(root, "agent", "pi-web", "faceid-credentials.json"), "utf8")) as { version: number; rpCredentials: Record<string, StoredCredential[]> };
	return { registryPath, call, ceremony, browser, unlock, firstUse, ask, poll, approve, enroll, checkedAgo, store };
}

type Host = Awaited<ReturnType<typeof startServer>>;

/** The laptop enrolls the host's first passkey (unbound, as today) and unlocks; the phone asks for its own. */
async function laptopEnrolledPhoneAsking(host: Host) {
	const owner = passkey();
	const laptop = await host.firstUse(host.browser("laptop"), owner);
	const phone = host.browser("phone", "phone-browser", IPHONE_SAFARI);
	const request = await host.ask(phone);
	return { owner, laptop, phone, request };
}

const idsOf = (options: Record<string, unknown> | undefined, field: "allowCredentials" | "excludeCredentials") =>
	((options?.[field] ?? []) as { id: string }[]).map((entry) => entry.id).sort();
const keyId = (key: Passkey) => key.id.toString("base64url");

describe("a passkey per device over http (secure mode)", () => {
	test("the phone asks, the laptop approves with a fresh check, the phone registers its own passkey and unlocks with it", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);
		const phoneKey = passkey();

		const status = await host.call(phone, "/api/faceid/status");
		expect(status.body).toMatchObject({ enrolled: true, canRegister: false, deviceEnrollment: true, usableCount: 1 });
		expect(request).toMatchObject({ deviceName: "phone" });
		expect(request.code).toMatch(/^\d{6}$/);
		expect(request.expiresInSeconds).toBeGreaterThan(290);
		expect((await host.poll(phone, request.requestId)).body).toMatchObject({ state: "pending", code: request.code, approvedBy: null });

		const listed = await host.call(laptop, "/api/faceid/approvals");
		expect(listed.body.requests).toEqual([
			{ requestId: request.requestId, code: request.code, deviceName: "phone", browser: "Safari on iPhone", expiresInSeconds: expect.any(Number) },
		]);
		const approved = await host.approve(laptop, owner, request.requestId);
		expect([approved.status, approved.body, approved.face]).toEqual([200, { ok: true, kind: "approve" }, ""]);
		expect((await host.call(laptop, "/api/faceid/approvals")).body.requests).toEqual([]);
		expect((await host.poll(phone, request.requestId)).body).toMatchObject({ state: "approved", approvedBy: "laptop" });

		expect((await host.call(phone, "/api/repos")).status).toBe(401);
		const enrolled = await host.enroll(phone, phoneKey, request.requestId);
		expect(idsOf(enrolled.options, "excludeCredentials")).toEqual([keyId(owner)]);
		expect([enrolled.status, enrolled.body]).toEqual([200, { ok: true, kind: "enroll" }]);
		expect(enrolled.face).toStartWith("pi_web_faceid=");
		expect((await host.call({ ...phone, face: enrolled.face }, "/api/repos")).status).toBe(200);
		expect((await host.poll(phone, request.requestId)).body.state).toBe("used");

		const unlocked = await host.ceremony(phone, { kind: "authenticate" }, phoneKey, assertion);
		expect(idsOf(unlocked.options, "allowCredentials")).toEqual([keyId(owner), keyId(phoneKey)].sort());
		expect([unlocked.status, unlocked.face.length > 0]).toEqual([200, true]);

		const stored = (await host.store()).rpCredentials[RP]!;
		expect(stored).toHaveLength(2);
		expect(stored[0]!.device).toBeUndefined();
		expect(stored[1]).toMatchObject({
			id: keyId(phoneKey),
			device: DEVICES.phone,
			deviceName: "phone",
			approvedBy: { requestId: request.requestId, device: DEVICES.laptop, deviceName: "laptop", credentialId: keyId(owner) },
		});
		expect((await host.store()).version).toBe(2);
		const passkeys = await host.call(laptop, "/api/faceid/passkeys");
		expect(passkeys.body.passkeys).toEqual([
			expect.objectContaining({ id: keyId(owner), deviceName: null, bound: false, thisDevice: false }),
			expect.objectContaining({ id: keyId(phoneKey), deviceName: "phone", bound: true, thisDevice: false, approvedBy: "laptop" }),
		]);
	});

	test("registering takes an approval: not before it, not after a denial, not twice", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);
		const phoneKey = passkey();

		const early = await host.enroll(phone, phoneKey, request.requestId);
		expect([early.status, early.body.error]).toEqual([400, "passkey_request_pending"]);
		expect(await host.call(phone, "/api/faceid/challenge", { kind: "enroll" })).toMatchObject({ status: 400 });

		const denied = await host.ask(phone);
		expect((await host.poll(phone, request.requestId)).status).toBe(404);
		expect((await host.call(laptop, "/api/faceid/approvals/deny", { requestId: denied.requestId })).status).toBe(200);
		expect((await host.poll(phone, denied.requestId)).body.state).toBe("denied");
		expect((await host.enroll(phone, phoneKey, denied.requestId)).body.error).toBe("passkey_request_denied");
		expect((await host.approve(laptop, owner, denied.requestId)).body.error).toBe("passkey_request_denied");
		expect((await host.call(laptop, "/api/faceid/approvals/deny", { requestId: denied.requestId })).body.error).toBe("passkey_request_denied");

		const granted = await host.ask(phone);
		expect((await host.approve(laptop, owner, granted.requestId)).status).toBe(200);
		expect((await host.enroll(phone, phoneKey, granted.requestId)).status).toBe(200);
		const again = await host.enroll(phone, passkey(), granted.requestId);
		expect([again.status, again.body.error, again.face]).toEqual([400, "passkey_request_used", ""]);
		expect((await host.approve(laptop, owner, granted.requestId)).body.error).toBe("passkey_request_used");
		expect((await host.store()).rpCredentials[RP]).toHaveLength(2);
	});

	test("approving takes a check of its own from another device, on a page that's unlocked", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);

		// a device never approves its own request, nor sees it
		const laptopChrome = host.browser("laptop", "laptop-chrome");
		const own = await host.ask(laptopChrome);
		expect((await host.call(laptop, "/api/faceid/approvals")).body.requests).toEqual([expect.objectContaining({ requestId: request.requestId })]);
		const mine = await host.approve(laptop, owner, own.requestId);
		expect([mine.status, mine.body.error]).toEqual([400, "own_passkey_request"]);

		// unlocked isn't enough: an unlock, or an approve challenge never answered, approves nothing
		await host.unlock(laptop, owner);
		expect((await host.call(laptop, "/api/faceid/challenge", { kind: "approve", requestId: request.requestId })).status).toBe(200);
		expect((await host.poll(phone, request.requestId)).body.state).toBe("pending");
		// and a check without the unlocked page isn't either
		const locked = await host.approve(host.browser("laptop", "laptop-locked"), owner, request.requestId);
		expect([locked.status, locked.body.error]).toEqual([401, "Face ID verification required."]);
		expect((await host.call(host.browser("tablet"), "/api/faceid/approvals")).status).toBe(401);
		// an approve challenge answered by another browser is spent, not approved
		const issued = await host.call(laptop, "/api/faceid/challenge", { kind: "approve", requestId: request.requestId });
		const challenge = (issued.body.options as { challenge: string }).challenge;
		const tablet = await host.unlock(host.browser("tablet"), owner);
		const stolen = await host.call(tablet, "/api/faceid/verify", { challengeId: issued.body.challengeId, credential: assertion(owner, challenge, RP, ORIGIN) });
		expect([stolen.status, stolen.body.error]).toEqual([400, "challenge_mismatch"]);
		expect((await host.poll(phone, request.requestId)).body.state).toBe("pending");

		// the phone, unlocked with the synced passkey, approves the laptop's other browser: the control
		const phoneUnlocked = await host.unlock(phone, owner);
		expect((await host.approve(phoneUnlocked, owner, own.requestId)).body).toEqual({ ok: true, kind: "approve" });
		expect((await host.poll(laptopChrome, own.requestId)).body).toMatchObject({ state: "approved", approvedBy: "phone" });
	});

	test("only the browser and device that asked can read or register the request", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);
		const phoneChrome = host.browser("phone", "phone-chrome");
		const phoneKey = passkey();

		expect((await host.poll(phoneChrome, request.requestId)).status).toBe(404);
		expect((await host.poll(laptop, request.requestId)).status).toBe(404);
		expect((await host.poll(phone, "nope")).status).toBe(404);
		expect((await host.poll(phone, request.requestId)).status).toBe(200);

		await host.approve(laptop, owner, request.requestId);
		for (const other of [phoneChrome, laptop, host.browser("tablet")]) {
			const res = await host.enroll(other, phoneKey, request.requestId);
			expect([res.status, res.body.error]).toEqual([400, "passkey_request_not_found"]);
		}
		const issued = await host.call(phone, "/api/faceid/challenge", { kind: "enroll", requestId: request.requestId });
		const challenge = (issued.body.options as { challenge: string }).challenge;
		const elsewhere = await host.call(phoneChrome, "/api/faceid/verify", { challengeId: issued.body.challengeId, credential: registration(phoneKey, challenge, RP, ORIGIN) });
		expect([elsewhere.status, elsewhere.body.error, elsewhere.face]).toEqual([400, "challenge_mismatch", ""]);
		expect((await host.enroll(phone, phoneKey, request.requestId)).status).toBe(200);
	});

	test("a bound passkey is offered to and verifies for its own device only", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);
		const phoneKey = passkey();
		await host.approve(laptop, owner, request.requestId);
		const enrolled = await host.enroll(phone, phoneKey, request.requestId);
		const phoneUnlocked = { ...phone, face: enrolled.face };

		const fromLaptop = await host.ceremony(laptop, { kind: "authenticate" }, phoneKey, assertion);
		expect(idsOf(fromLaptop.options, "allowCredentials")).toEqual([keyId(owner)]);
		expect([fromLaptop.status, fromLaptop.body.error, fromLaptop.face]).toEqual([400, "credential_bound_to_another_device", ""]);
		const fromTablet = await host.ceremony(host.browser("tablet"), { kind: "authenticate" }, owner, assertion);
		expect(idsOf(fromTablet.options, "allowCredentials")).toEqual([keyId(owner)]);
		expect(fromTablet.status).toBe(200);
		const fromPhone = await host.ceremony(phone, { kind: "authenticate" }, phoneKey, assertion);
		expect(idsOf(fromPhone.options, "allowCredentials")).toEqual([keyId(owner), keyId(phoneKey)].sort());
		expect(fromPhone.status).toBe(200);
		// approving runs the same rule: the phone's passkey approves nothing from the laptop
		const tabletAsks = await host.ask(host.browser("tablet"));
		expect((await host.approve(laptop, phoneKey, tabletAsks.requestId)).body.error).toBe("credential_bound_to_another_device");

		// with the unbound passkey gone, the laptop has none it can use: it isn't offered the phone's, it's told so
		expect((await host.call(phoneUnlocked, "/api/faceid/passkeys/remove", { id: keyId(owner) })).status).toBe(200);
		const none = await host.call(laptop, "/api/faceid/challenge", { kind: "authenticate" });
		expect([none.status, none.body.error]).toEqual([400, "faceid_no_passkey_for_device"]);
		expect((await host.call(laptop, "/api/faceid/status")).body).toMatchObject({ enrolled: true, usableCount: 0, deviceEnrollment: true });
		expect((await host.ceremony(phone, { kind: "authenticate" }, phoneKey, assertion)).status).toBe(200);
	});

	test("first use is unchanged, and a request needs an enrolled host", async () => {
		const host = await startServer();
		const phone = host.browser("phone");
		const early = await host.call(phone, "/api/faceid/enrollment", {});
		expect([early.status, early.body.error]).toEqual([400, "faceid_not_enrolled"]);
		expect((await host.call(phone, "/api/faceid/status")).body).toMatchObject({ enrolled: false, canRegister: true, deviceEnrollment: false });

		const owner = passkey();
		await host.firstUse(host.browser("laptop"), owner);
		expect((await host.call(phone, "/api/faceid/challenge", { kind: "register" })).status).toBe(403);
		// the phone has the synced passkey: it unlocks with it as before, from any device
		expect((await host.ceremony(phone, { kind: "authenticate" }, owner, assertion)).status).toBe(200);
		const stored = (await host.store()).rpCredentials[RP]!;
		expect(stored.map((cred) => cred.device)).toEqual([undefined]);
	});

	test("no request without a device certificate", async () => {
		const host = await startServer({ secure: false });
		const laptop = host.browser("laptop");
		const res = await host.call(laptop, "/api/faceid/enrollment", {});
		expect(res.status).toBe(403);
		expect(String(res.body.error)).toContain("certificate");
		expect((await host.call(laptop, "/api/faceid/status")).body).toMatchObject({ deviceEnrollment: false });
	});

	test("the caps: one request a device at a time, five a device an hour", async () => {
		const host = await startServer();
		const { phone, request } = await laptopEnrolledPhoneAsking(host);
		const replacing = await host.ask(phone);
		expect((await host.poll(phone, request.requestId)).status).toBe(404);
		expect((await host.poll(phone, replacing.requestId)).body.state).toBe("pending");
		for (let i = 0; i < 3; i += 1) await host.ask(phone);
		const capped = await host.call(phone, "/api/faceid/enrollment", {});
		expect([capped.status, capped.body.error]).toEqual([429, "too_many_passkey_requests"]);
		expect((await host.call(host.browser("tablet"), "/api/faceid/enrollment", {})).status).toBe(200);
	});

	test("passkeys: removing one takes a fresh check, and never the last", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);
		const phoneKey = passkey();
		await host.approve(laptop, owner, request.requestId);
		await host.enroll(phone, phoneKey, request.requestId);

		const stale = await host.call(host.checkedAgo(laptop, 16 * 60_000), "/api/faceid/passkeys/remove", { id: keyId(phoneKey) });
		expect([stale.status, stale.body.error]).toEqual([401, "Fresh Face ID verification required."]);
		expect((await host.call(host.checkedAgo(laptop, 16 * 60_000), "/api/faceid/passkeys")).status).toBe(200);
		expect((await host.call(host.browser("laptop", "laptop-locked"), "/api/faceid/passkeys")).status).toBe(401);
		expect((await host.call(laptop, "/api/faceid/passkeys/remove", { id: "nope" })).status).toBe(404);

		expect((await host.call(host.checkedAgo(laptop, 60_000), "/api/faceid/passkeys/remove", { id: keyId(phoneKey) })).status).toBe(200);
		const last = await host.call(laptop, "/api/faceid/passkeys/remove", { id: keyId(owner) });
		expect([last.status, last.body.error]).toEqual([409, "last_passkey"]);
		expect(((await host.call(laptop, "/api/faceid/passkeys")).body.passkeys as unknown[]).length).toBe(1);
		const gone = await host.ceremony(phone, { kind: "authenticate" }, phoneKey, assertion);
		expect([gone.status, gone.body.error]).toEqual([400, "credential_not_registered"]);
	});

	test("revoking a device: its passkey stops verifying and drops out of the list", async () => {
		const host = await startServer();
		const { owner, laptop, phone, request } = await laptopEnrolledPhoneAsking(host);
		const phoneKey = passkey();
		await host.approve(laptop, owner, request.requestId);
		await host.enroll(phone, phoneKey, request.requestId);
		expect((await host.store()).rpCredentials[RP]).toHaveLength(2);

		await saveDeviceRegistry(host.registryPath, {
			version: 1,
			devices: [deviceRecord("laptop"), deviceRecord("phone", "2026-02-01T00:00:00.000Z"), deviceRecord("tablet")],
		});
		const refused = await host.call(phone, "/api/faceid/challenge", { kind: "authenticate" });
		expect([refused.status, refused.body.error]).toEqual([403, "Client certificate device has been revoked."]);
		const listed = await host.call(laptop, "/api/faceid/passkeys");
		expect((listed.body.passkeys as { id: string }[]).map((entry) => entry.id)).toEqual([keyId(owner)]);
		expect((await host.store()).rpCredentials[RP]!.map((cred) => cred.id)).toEqual([keyId(owner)]);
	});
});
