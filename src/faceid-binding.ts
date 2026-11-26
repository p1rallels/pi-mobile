/** Who asked for a challenge: the browser (its client id) and, in secure mode, its mTLS device fingerprint (else null). */
export interface ChallengeAsker {
	clientId: string;
	device: string | null;
}

/** What a challenge is bound to: verify takes it only for the same RP and origin, from the same browser and device. */
export interface ChallengeBinding extends ChallengeAsker {
	rpId: string;
	origin: string;
}

const BINDING_FIELDS = ["rpId", "origin", "clientId", "device"] as const satisfies readonly (keyof ChallengeBinding)[];

/** The first field a presented ceremony differs from its challenge in, or null when it's the same RP, origin, browser and device. */
export function bindingMismatch(issued: ChallengeBinding, presented: ChallengeBinding): keyof ChallengeBinding | null {
	return BINDING_FIELDS.find((field) => issued[field] !== presented[field]) ?? null;
}
