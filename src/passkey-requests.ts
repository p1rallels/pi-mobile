// A device that can't use the host's passkeys asks to add its own; a device that can approves it with a fresh check.
// Requests live in memory only (they last minutes), so a restart drops them. Everything here is pure: FaceIdService
// keeps the state and runs these.

import { randomBytes, randomInt } from "node:crypto";
import { bindingMismatch, type ChallengeBinding } from "./faceid-binding.ts";

export const PASSKEY_REQUEST_TTL_MS = 5 * 60_000;
/** A device opens at most this many requests per window, replaced ones included. */
export const PASSKEY_REQUESTS_PER_DEVICE = 5;
export const PASSKEY_REQUEST_WINDOW_MS = 60 * 60_000;
/** Requests waiting for an approval or a registration, across every device. */
export const MAX_OPEN_PASSKEY_REQUESTS = 32;

export type PasskeyRequestState = "pending" | "approved" | "denied" | "used";

/** Who approved a request: the device and the passkey it passed the check with. */
export interface PasskeyApproval {
	device: string;
	deviceName: string | null;
	credentialId: string;
	at: number;
}

/** What a request is for and from: the RP and origin, the browser, and the device its mTLS cert names. */
export interface PasskeyRequester extends ChallengeBinding {
	device: string;
	deviceName: string;
	browser: string;
}

export interface PasskeyRequest extends PasskeyRequester {
	id: string;
	/** six digits both pages show, so the approver knows which request it approves */
	code: string;
	createdAt: number;
	expiresAt: number;
	state: PasskeyRequestState;
	approvedBy: PasskeyApproval | null;
}

export interface PasskeyRequests {
	byId: ReadonlyMap<string, PasskeyRequest>;
	/** when each device opened its requests, within the window */
	opened: ReadonlyMap<string, readonly number[]>;
}

export type OpenRefusal = "too_many_passkey_requests" | "too_many_open_passkey_requests";

export type RequestRefusal =
	| "passkey_request_not_found"
	| "passkey_request_expired"
	| "passkey_request_pending"
	| "passkey_request_approved"
	| "passkey_request_denied"
	| "passkey_request_used"
	| "own_passkey_request"
	| "passkey_request_needs_device";

/** How the requesting page sees its request. */
export interface RequesterView {
	state: PasskeyRequestState | "expired";
	code: string;
	expiresInSeconds: number;
	approvedBy: string | null;
}

/** How an approving page sees a request from another device. */
export interface ApprovalView {
	requestId: string;
	code: string;
	deviceName: string;
	browser: string;
	expiresInSeconds: number;
}

/** A device's approver or denier: the RP it's on and its device. */
export interface RequestDecider {
	rpId: string;
	device: string | null;
}

export const noPasskeyRequests = (): PasskeyRequests => ({ byId: new Map(), opened: new Map() });

export const drawRequestId = (): string => randomBytes(24).toString("base64url");
export const drawRequestCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0");

const isOpen = (request: PasskeyRequest): boolean => request.state === "pending" || request.state === "approved";
const secondsLeft = (request: PasskeyRequest, now: number): number => Math.max(0, Math.ceil((request.expiresAt - now) / 1000));

/** Drops expired requests and openings older than the window. */
export function liveRequests(requests: PasskeyRequests, now: number): PasskeyRequests {
	const byId = new Map([...requests.byId].filter(([, request]) => request.expiresAt > now));
	const opened = new Map(
		[...requests.opened]
			.map(([device, times]) => [device, times.filter((at) => now - at < PASSKEY_REQUEST_WINDOW_MS)] as const)
			.filter(([, times]) => times.length > 0),
	);
	return { byId, opened };
}

/** Opens a request, replacing any the same device has; refused past the device's cap or the global one. */
export function openRequest(
	requests: PasskeyRequests,
	requester: PasskeyRequester,
	now: number,
	draw = { id: drawRequestId(), code: drawRequestCode() },
): { requests: PasskeyRequests; request: PasskeyRequest } | { refusal: OpenRefusal } {
	const current = liveRequests(requests, now);
	const openedByDevice = current.opened.get(requester.device) ?? [];
	if (openedByDevice.length >= PASSKEY_REQUESTS_PER_DEVICE) return { refusal: "too_many_passkey_requests" };
	const kept = [...current.byId.values()].filter((request) => request.device !== requester.device);
	if (kept.filter(isOpen).length >= MAX_OPEN_PASSKEY_REQUESTS) return { refusal: "too_many_open_passkey_requests" };
	const request: PasskeyRequest = {
		...requester,
		id: draw.id,
		code: draw.code,
		createdAt: now,
		expiresAt: now + PASSKEY_REQUEST_TTL_MS,
		state: "pending",
		approvedBy: null,
	};
	return {
		request,
		requests: {
			byId: new Map([...kept.map((entry) => [entry.id, entry] as const), [request.id, request]]),
			opened: new Map([...current.opened, [requester.device, [...openedByDevice, now]]]),
		},
	};
}

export function withRequest(requests: PasskeyRequests, request: PasskeyRequest): PasskeyRequests {
	return { ...requests, byId: new Map([...requests.byId, [request.id, request]]) };
}

const stateRefusal: Record<PasskeyRequestState, RequestRefusal> = {
	pending: "passkey_request_pending",
	approved: "passkey_request_approved",
	denied: "passkey_request_denied",
	used: "passkey_request_used",
};

/** Why this device can't approve (or deny) the request, or null: it must be pending, unexpired, on the same RP. */
function decisionRefusal(request: PasskeyRequest | undefined, decider: RequestDecider, now: number): RequestRefusal | null {
	if (!request || request.rpId !== decider.rpId) return "passkey_request_not_found";
	if (request.expiresAt <= now) return "passkey_request_expired";
	if (request.state !== "pending") return stateRefusal[request.state];
	return null;
}

/** Approving also needs a device of its own, and never the requesting one. */
export function approvalRefusal(request: PasskeyRequest | undefined, approver: RequestDecider, now: number): RequestRefusal | null {
	if (approver.device === null) return "passkey_request_needs_device";
	if (request && request.device === approver.device) return "own_passkey_request";
	return decisionRefusal(request, approver, now);
}

export const denialRefusal = decisionRefusal;

/** Why the asker can't register a passkey on this request, or null: its own browser and device, approved, unexpired, unused. */
export function enrollmentRefusal(request: PasskeyRequest | undefined, asker: ChallengeBinding, now: number): RequestRefusal | null {
	if (!request || bindingMismatch(request, asker)) return "passkey_request_not_found";
	if (request.expiresAt <= now) return "passkey_request_expired";
	return request.state === "approved" ? null : stateRefusal[request.state];
}

/** The request as its own browser and device see it on this RP (origin aside: a GET carries none), or null. */
export function requesterView(request: PasskeyRequest | undefined, asker: Omit<ChallengeBinding, "origin">, now: number): RequesterView | null {
	if (!request || request.rpId !== asker.rpId || request.clientId !== asker.clientId || request.device !== asker.device) return null;
	return {
		state: request.expiresAt <= now ? "expired" : request.state,
		code: request.code,
		expiresInSeconds: secondsLeft(request, now),
		approvedBy: request.approvedBy?.deviceName ?? null,
	};
}

/** The pending requests an approver on this RP can act on: every other device's, oldest first. */
export function approvalsFor(requests: PasskeyRequests, approver: RequestDecider, now: number): ApprovalView[] {
	return [...requests.byId.values()]
		.filter((request) => approvalRefusal(request, approver, now) === null)
		.sort((a, b) => a.createdAt - b.createdAt)
		.map((request) => ({
			requestId: request.id,
			code: request.code,
			deviceName: request.deviceName,
			browser: request.browser,
			expiresInSeconds: secondsLeft(request, now),
		}));
}

const BROWSERS: readonly [RegExp, string][] = [
	[/Edg(?:e|A|iOS)?\//, "Edge"],
	[/OPR\/|Opera/, "Opera"],
	[/Firefox\/|FxiOS\//, "Firefox"],
	[/CriOS\/|Chrome\//, "Chrome"],
	[/Safari\//, "Safari"],
];

const SYSTEMS: readonly [RegExp, string][] = [
	[/iPhone/, "iPhone"],
	[/iPad/, "iPad"],
	[/Android/, "Android"],
	[/CrOS/, "ChromeOS"],
	[/Macintosh|Mac OS X/, "macOS"],
	[/Windows/, "Windows"],
	[/Linux/, "Linux"],
];

/** "Safari on iPhone", from a User-Agent: enough for an approver to tell which browser asks. */
export function browserSummary(userAgent: string | null | undefined): string {
	const ua = (userAgent ?? "").slice(0, 1024);
	const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? "A browser";
	const system = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];
	return system ? `${browser} on ${system}` : browser;
}
