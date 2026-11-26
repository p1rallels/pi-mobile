import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { homedir } from "node:os";

import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type AuthenticatorTransportFuture,
	type PublicKeyCredentialCreationOptionsJSON,
	type PublicKeyCredentialRequestOptionsJSON,
	type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { bindingMismatch, type ChallengeAsker, type ChallengeBinding } from "./faceid-binding.ts";
import {
	approvalRefusal,
	approvalsFor,
	denialRefusal,
	enrollmentRefusal,
	liveRequests,
	noPasskeyRequests,
	openRequest,
	requesterView,
	withRequest,
	type ApprovalView,
	type PasskeyRequest,
	type PasskeyRequester,
	type PasskeyRequests,
	type RequestDecider,
	type RequesterView,
} from "./passkey-requests.ts";
import { isMissingFileError, readPrivateJsonFile, writePrivateJsonFile } from "./private-state.ts";

export { bindingMismatch, type ChallengeAsker, type ChallengeBinding } from "./faceid-binding.ts";

/**
 * - register: the RP's first passkey (first use only)
 * - authenticate: a check that unlocks the page
 * - approve: a check that approves another device's request to add a passkey, and nothing else
 * - enroll: the registration an approved request allows, bound to the device that asked
 */
export type ChallengeKind = "register" | "authenticate" | "approve" | "enroll";

export type ChallengePurpose =
	| { kind: "register" }
	| { kind: "authenticate" }
	| { kind: "approve"; requestId: string; approverName: string | null }
	| { kind: "enroll"; requestId: string };

/** Who added a device's passkey: the approving device and the passkey it passed its check with. */
export interface StoredApproval {
	requestId: string;
	device: string;
	deviceName: string | null;
	credentialId: string;
	at: string;
}

/**
 * A passkey. One with a device (an mTLS cert fingerprint) was added through an approved request and verifies only for
 * requests carrying that device's cert; one without (first use, and every passkey from before) verifies from any device.
 * The store stays at version 2: the binding fields are optional, so older entries read as unbound.
 */
export interface StoredCredential {
	id: string;
	publicKey: string;
	counter: number;
	transports?: AuthenticatorTransportFuture[];
	createdAt: string;
	lastUsedAt: string;
	device?: string;
	deviceName?: string;
	approvedBy?: StoredApproval;
}

interface FaceIdStore {
	version: 2;
	rpCredentials: Record<string, StoredCredential[]>;
}

interface ChallengeRecord extends ChallengeBinding {
	id: string;
	purpose: ChallengePurpose;
	expectedChallenge: string;
	expiresAt: number;
	/** the requester key that asked for it (see requester-key.ts) */
	requester: string;
}

interface VerifyOutcome {
	ok: true;
	kind: ChallengeKind;
}

/** A passkey as the list shows it. */
export interface PasskeyView {
	id: string;
	/** the device it's bound to, by name, or null for any device */
	deviceName: string | null;
	bound: boolean;
	/** bound to the device asking */
	thisDevice: boolean;
	approvedBy: string | null;
	createdAt: string;
	lastUsedAt: string;
}

const CHALLENGE_TTL_MS = 90_000;
const MAX_PENDING_CHALLENGES = 256;
/** a requester past this drops its own oldest pending challenge, so no one requester fills the shared store */
export const MAX_PENDING_CHALLENGES_PER_REQUESTER = 8;

/**
 * Why a ceremony can't run against an RP that holds this many credentials, or null. First-use registration is first use
 * only (a device adds one to an enrolled RP only through an approved request, never this way), so it's asked when a
 * challenge is issued and again when one is verified.
 */
export function ceremonyRefusal(kind: "register" | "authenticate", credentialCount: number): "faceid_not_enrolled" | "faceid_already_enrolled" | null {
	if (kind === "authenticate") return credentialCount === 0 ? "faceid_not_enrolled" : null;
	return credentialCount > 0 ? "faceid_already_enrolled" : null;
}

/** Whether a request from this device may use the passkey: an unbound one from anywhere, a bound one only from its device. */
export function usableBy(credential: Pick<StoredCredential, "device">, device: string | null): boolean {
	return credential.device === undefined || credential.device === device;
}

/** Why a check can't run from this device, or null: the RP needs a passkey, and one this device may use. */
export function authenticationRefusal(credentials: readonly StoredCredential[], device: string | null): "faceid_not_enrolled" | "faceid_no_passkey_for_device" | null {
	if (credentials.length === 0) return "faceid_not_enrolled";
	return credentials.some((cred) => usableBy(cred, device)) ? null : "faceid_no_passkey_for_device";
}

/**
 * The passkeys left once those bound to devices gone from the registry (revoked, or replaced by a new cert) are dropped.
 * Never all of them: an RP left with none would be open to first use again, so then they stay (they verify for no one).
 */
export function withoutGoneDevices(credentials: readonly StoredCredential[], isGone: (device: string) => boolean): readonly StoredCredential[] {
	const kept = credentials.filter((cred) => cred.device === undefined || !isGone(cred.device));
	return kept.length > 0 ? kept : credentials;
}

/** Why the passkey can't be removed, or null: it must be there, and not the RP's last. */
export function removalRefusal(credentials: readonly StoredCredential[], id: string): "passkey_not_found" | "last_passkey" | null {
	if (!credentials.some((cred) => cred.id === id)) return "passkey_not_found";
	return credentials.length <= 1 ? "last_passkey" : null;
}

export function passkeyView(credential: StoredCredential, device: string | null): PasskeyView {
	const bound = credential.device !== undefined;
	return {
		id: credential.id,
		deviceName: bound ? (credential.deviceName ?? credential.device!.slice(0, 16)) : null,
		bound,
		thisDevice: bound && credential.device === device,
		approvedBy: credential.approvedBy ? (credential.approvedBy.deviceName ?? credential.approvedBy.device.slice(0, 16)) : null,
		createdAt: credential.createdAt,
		lastUsedAt: credential.lastUsedAt,
	};
}

const credentialDescriptor = (cred: StoredCredential) => ({ id: cred.id, transports: cred.transports });

export class FaceIdService {
	private storePath: string;
	private challenges = new Map<string, ChallengeRecord>();
	private requests: PasskeyRequests = noPasskeyRequests();
	/** the last store change in line: each one reads, checks and writes the store after the one before it is done */
	private verifying: Promise<unknown> = Promise.resolve();

	constructor(storePath = join(homedir(), ".pi", "agent", "pi-web", "faceid-credentials.json")) {
		this.storePath = storePath;
	}

	private async readStore(): Promise<FaceIdStore> {
		try {
			const parsed = await readPrivateJsonFile<unknown>(this.storePath);
			if (!parsed || typeof parsed !== "object") {
				throw new Error(`Invalid Face ID store: ${this.storePath}`);
			}
			const store = parsed as Partial<FaceIdStore>;
			if (store.version !== 2 || !store.rpCredentials || typeof store.rpCredentials !== "object" || Array.isArray(store.rpCredentials)) {
				throw new Error(`Invalid Face ID store: ${this.storePath}`);
			}
			return { version: 2, rpCredentials: store.rpCredentials };
		} catch (error) {
			if (isMissingFileError(error)) {
				return { version: 2, rpCredentials: {} };
			}
			throw error;
		}
	}

	private async writeStore(store: FaceIdStore): Promise<void> {
		await writePrivateJsonFile(this.storePath, store);
	}

	/** Runs a read-check-write of the store after the one before it is done. */
	private serialize<T>(run: () => Promise<T>): Promise<T> {
		const outcome = this.verifying.then(run);
		this.verifying = outcome.catch(() => undefined);
		return outcome;
	}

	private pruneChallenges(now = Date.now()): void {
		for (const [id, challenge] of this.challenges.entries()) {
			if (challenge.expiresAt <= now) {
				this.challenges.delete(id);
			}
		}
	}

	/** Stores a challenge, first dropping its requester's oldest pending ones (a Map iterates in insertion order) past the per-requester cap. */
	private remember(record: ChallengeRecord): void {
		const own = [...this.challenges.values()].filter((challenge) => challenge.requester === record.requester);
		for (const stale of own.slice(0, Math.max(0, own.length - MAX_PENDING_CHALLENGES_PER_REQUESTER + 1))) {
			this.challenges.delete(stale.id);
		}
		this.challenges.set(record.id, record);
	}

	private async listCredentialsForRp(rpId: string): Promise<StoredCredential[]> {
		const store = await this.readStore();
		const credentials = store.rpCredentials[rpId];
		return Array.isArray(credentials) ? credentials : [];
	}

	private request(id: string, now = Date.now()): PasskeyRequest | undefined {
		this.requests = liveRequests(this.requests, now);
		return this.requests.byId.get(id);
	}

	async status(rpId: string): Promise<{ enrolled: boolean; credentialCount: number }> {
		const credentials = await this.listCredentialsForRp(rpId);
		return {
			enrolled: credentials.length > 0,
			credentialCount: credentials.length,
		};
	}

	/** How many of the RP's passkeys a request from this device may use. */
	async usableCount(rpId: string, device: string | null): Promise<number> {
		return (await this.listCredentialsForRp(rpId)).filter((cred) => usableBy(cred, device)).length;
	}

	private purposeRefusal(purpose: ChallengePurpose, credentials: readonly StoredCredential[], binding: ChallengeBinding): string | null {
		switch (purpose.kind) {
			case "register":
				return ceremonyRefusal("register", credentials.length);
			case "authenticate":
				return authenticationRefusal(credentials, binding.device);
			case "approve":
				return authenticationRefusal(credentials, binding.device) ?? approvalRefusal(this.request(purpose.requestId), binding, Date.now());
			case "enroll":
				return enrollmentRefusal(this.request(purpose.requestId), binding, Date.now());
		}
	}

	async createChallenge(
		purpose: ChallengePurpose,
		rpId: string,
		origin: string,
		requester: string,
		asker: ChallengeAsker,
	): Promise<{
		challengeId: string;
		kind: ChallengeKind;
		options: PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON;
	}> {
		this.pruneChallenges();
		if (this.challenges.size >= MAX_PENDING_CHALLENGES) {
			throw new Error("too_many_pending_faceid_challenges");
		}
		const credentials = await this.listCredentialsForRp(rpId);
		const binding: ChallengeBinding = { rpId, origin, clientId: asker.clientId, device: asker.device };
		const refusal = this.purposeRefusal(purpose, credentials, binding);
		if (refusal) throw new Error(refusal);

		const challengeId = isoBase64URL.fromBuffer(randomBytes(24));
		const expiresAt = Date.now() + CHALLENGE_TTL_MS;
		const { kind } = purpose;

		if (kind === "register" || kind === "enroll") {
			const options = await generateRegistrationOptions({
				rpName: "pi-web",
				rpID: rpId,
				userName: `pi-web@${rpId}`,
				userDisplayName: "pi-web operator",
				timeout: 60_000,
				attestationType: "none",
				authenticatorSelection: {
					userVerification: "required",
					residentKey: "preferred",
				},
				excludeCredentials: credentials.map(credentialDescriptor),
			});

			this.remember({ id: challengeId, purpose, ...binding, expectedChallenge: options.challenge, expiresAt, requester });
			return { challengeId, kind, options };
		}

		const options = await generateAuthenticationOptions({
			rpID: rpId,
			timeout: 45_000,
			userVerification: "required",
			allowCredentials: credentials.filter((cred) => usableBy(cred, binding.device)).map(credentialDescriptor),
		});

		this.remember({ id: challengeId, purpose, ...binding, expectedChallenge: options.challenge, expiresAt, requester });
		return { challengeId, kind, options };
	}

	/** What a pending challenge is for, without taking it; null when there's none by that id. */
	challengeKind(challengeId: string): ChallengeKind | null {
		this.pruneChallenges();
		return this.challenges.get(challengeId)?.purpose.kind ?? null;
	}

	private resolveChallenge(challengeId: string): ChallengeRecord {
		this.pruneChallenges();
		const challenge = this.challenges.get(challengeId);
		if (!challenge || challenge.expiresAt < Date.now()) {
			throw new Error("challenge_expired");
		}
		this.challenges.delete(challengeId);
		return challenge;
	}

	/** Takes a challenge (once: a refused one is gone too) and verifies the ceremony, if it's presented for what it was issued for. */
	async verify(challengeId: string, credentialPayload: unknown, presented: ChallengeBinding): Promise<VerifyOutcome> {
		const challenge = this.resolveChallenge(challengeId);
		if (bindingMismatch(challenge, presented)) throw new Error("challenge_mismatch");
		return this.serialize(async (): Promise<VerifyOutcome> => {
			const { purpose } = challenge;
			switch (purpose.kind) {
				case "register":
				case "enroll":
					await this.verifyRegistration(challenge, purpose, credentialPayload);
					break;
				case "authenticate":
					await this.verifyAuthentication(challenge, credentialPayload);
					break;
				case "approve":
					this.approve(purpose, challenge, await this.verifyAuthentication(challenge, credentialPayload));
					break;
			}
			return { ok: true, kind: purpose.kind };
		});
	}

	private async verifyRegistration(
		challenge: ChallengeRecord,
		purpose: Extract<ChallengePurpose, { kind: "register" | "enroll" }>,
		credentialPayload: unknown,
	): Promise<void> {
		const response = credentialPayload as RegistrationResponseJSON;

		const verification = await verifyRegistrationResponse({
			response,
			expectedChallenge: challenge.expectedChallenge,
			expectedOrigin: challenge.origin,
			expectedRPID: challenge.rpId,
			requireUserVerification: true,
			requireUserPresence: true,
		});

		if (!verification.verified) {
			throw new Error("registration_verification_failed");
		}

		const credential = verification.registrationInfo.credential;
		const id = isoBase64URL.trimPadding(credential.id);
		const store = await this.readStore();
		const existing = Array.isArray(store.rpCredentials[challenge.rpId]) ? store.rpCredentials[challenge.rpId]! : [];
		if (purpose.kind === "register") {
			const refusal = ceremonyRefusal("register", existing.length);
			if (refusal) throw new Error(refusal);
		}
		if (existing.some((entry) => entry.id === id)) {
			throw new Error("credential_already_registered");
		}

		const now = new Date().toISOString();
		const next: StoredCredential = {
			id,
			publicKey: isoBase64URL.fromBuffer(credential.publicKey),
			counter: credential.counter,
			transports: credential.transports,
			createdAt: now,
			lastUsedAt: now,
		};
		// the request is taken before the write, so two registrations on it can't both land; a failed write gives it back
		const claimed = purpose.kind === "enroll" ? this.claimEnrollment(purpose.requestId, challenge) : null;
		store.rpCredentials[challenge.rpId] = [...existing, claimed ? { ...next, ...claimed.binding } : next];
		try {
			await this.writeStore(store);
		} catch (error) {
			if (claimed) this.requests = withRequest(this.requests, claimed.request);
			throw error;
		}
	}

	/** Marks an approved request used and returns what its passkey is bound to, or throws why it can't be. */
	private claimEnrollment(requestId: string, challenge: ChallengeRecord): { request: PasskeyRequest; binding: Partial<StoredCredential> } {
		const now = Date.now();
		const request = this.request(requestId, now);
		const refusal = enrollmentRefusal(request, challenge, now);
		if (refusal || !request?.approvedBy) throw new Error(refusal ?? "passkey_request_pending");
		this.requests = withRequest(this.requests, { ...request, state: "used" });
		const { approvedBy } = request;
		return {
			request,
			binding: {
				device: request.device,
				deviceName: request.deviceName,
				approvedBy: {
					requestId,
					device: approvedBy.device,
					deviceName: approvedBy.deviceName,
					credentialId: approvedBy.credentialId,
					at: new Date(approvedBy.at).toISOString(),
				},
			},
		};
	}

	/** Approves the request the check named, if it's still pending: it may have been denied, replaced or run out meanwhile. */
	private approve(purpose: Extract<ChallengePurpose, { kind: "approve" }>, challenge: ChallengeRecord, credentialId: string): void {
		const now = Date.now();
		const request = this.request(purpose.requestId, now);
		const refusal = approvalRefusal(request, challenge, now);
		if (refusal || !request || challenge.device === null) throw new Error(refusal ?? "passkey_request_needs_device");
		this.requests = withRequest(this.requests, {
			...request,
			state: "approved",
			approvedBy: { device: challenge.device, deviceName: purpose.approverName, credentialId, at: now },
		});
	}

	/** Verifies a check and returns the id of the passkey it passed with. */
	private async verifyAuthentication(challenge: ChallengeRecord, credentialPayload: unknown): Promise<string> {
		const response = credentialPayload as AuthenticationResponseJSON;
		const responseId = typeof response?.id === "string" ? isoBase64URL.trimPadding(response.id) : null;
		if (!responseId) throw new Error("invalid_credential_id");

		const store = await this.readStore();
		const credentials = store.rpCredentials[challenge.rpId] ?? [];
		const idx = credentials.findIndex((entry) => entry.id === responseId);
		if (idx < 0) throw new Error("credential_not_registered");

		const entry = credentials[idx]!;
		if (!usableBy(entry, challenge.device)) throw new Error("credential_bound_to_another_device");
		const verification = await verifyAuthenticationResponse({
			response,
			expectedChallenge: challenge.expectedChallenge,
			expectedOrigin: challenge.origin,
			expectedRPID: challenge.rpId,
			credential: {
				id: entry.id,
				publicKey: isoBase64URL.toBuffer(entry.publicKey),
				counter: entry.counter,
				transports: entry.transports,
			},
			requireUserVerification: true,
		});

		if (!verification.verified) {
			throw new Error("authentication_verification_failed");
		}

		const now = new Date().toISOString();
		credentials[idx] = {
			...entry,
			counter: verification.authenticationInfo.newCounter,
			lastUsedAt: now,
		};
		store.rpCredentials[challenge.rpId] = credentials;
		await this.writeStore(store);

		return entry.id;
	}

	/** A device asks to add a passkey of its own; it replaces any request it had. The RP must have a passkey already. */
	async openPasskeyRequest(requester: PasskeyRequester): Promise<PasskeyRequest> {
		const refusal = ceremonyRefusal("authenticate", (await this.listCredentialsForRp(requester.rpId)).length);
		if (refusal) throw new Error(refusal);
		const opened = openRequest(this.requests, requester, Date.now());
		if ("refusal" in opened) throw new Error(opened.refusal);
		this.requests = opened.requests;
		return opened.request;
	}

	/** The request as the browser and device that opened it see it, or null for anyone else. */
	passkeyRequestFor(requestId: string, asker: Omit<ChallengeBinding, "origin">): RequesterView | null {
		const now = Date.now();
		return requesterView(this.request(requestId, now), asker, now);
	}

	/** Other devices' pending requests on this RP, for a page that can approve them. */
	pendingApprovals(approver: RequestDecider): ApprovalView[] {
		const now = Date.now();
		this.requests = liveRequests(this.requests, now);
		return approvalsFor(this.requests, approver, now);
	}

	denyPasskeyRequest(requestId: string, denier: RequestDecider): void {
		const now = Date.now();
		const request = this.request(requestId, now);
		const refusal = denialRefusal(request, denier, now);
		if (refusal || !request) throw new Error(refusal ?? "passkey_request_not_found");
		this.requests = withRequest(this.requests, { ...request, state: "denied" });
	}

	/** Drops passkeys bound to devices that are gone, on every RP, and returns this RP's. */
	private async prunedStore(isGone: (device: string) => boolean): Promise<FaceIdStore> {
		const store = await this.readStore();
		let changed = false;
		for (const [rpId, credentials] of Object.entries(store.rpCredentials)) {
			if (!Array.isArray(credentials)) continue;
			const kept = withoutGoneDevices(credentials, isGone);
			if (kept.length === credentials.length) continue;
			store.rpCredentials[rpId] = [...kept];
			changed = true;
		}
		if (changed) await this.writeStore(store);
		return store;
	}

	/** The RP's passkeys, after dropping the ones whose device is gone from the registry. */
	listPasskeys(rpId: string, device: string | null, isGone: (device: string) => boolean): Promise<PasskeyView[]> {
		return this.serialize(async () => {
			const store = await this.prunedStore(isGone);
			return (store.rpCredentials[rpId] ?? []).map((cred) => passkeyView(cred, device));
		});
	}

	/** Removes one of the RP's passkeys; never its last. */
	removePasskey(rpId: string, credentialId: string, isGone: (device: string) => boolean): Promise<void> {
		return this.serialize(async () => {
			const store = await this.prunedStore(isGone);
			const credentials = store.rpCredentials[rpId] ?? [];
			const refusal = removalRefusal(credentials, credentialId);
			if (refusal) throw new Error(refusal);
			store.rpCredentials[rpId] = credentials.filter((cred) => cred.id !== credentialId);
			await this.writeStore(store);
		});
	}
}
