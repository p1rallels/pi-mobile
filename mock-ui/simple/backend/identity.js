// Who someone is and which company a pi belongs to, from whatever the backend knows (a Google sign-in, a config, or only
// an email). Pure: no storage, no network. Nothing is assumed: what can't be worked out stays empty and the UI shows a
// neutral placeholder.

/** Email domains that belong to everyone, so they never name a company. */
const PUBLIC_DOMAINS = new Set([
	"gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com",
	"me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "example.com",
]);

const words = (s) => s.trim().split(/\s+/).filter(Boolean);
const capitalize = (w) => (w ? w[0].toUpperCase() + w.slice(1) : "");
const clean = (v) => (typeof v === "string" ? v.trim() : "");
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** "sam.lee@x.com" -> "Sam Lee"; "pat_kim" -> "Pat Kim"; "" when there is nothing to go on. */
export function nameFromEmail(email) {
	const local = clean(email).split("@")[0] ?? "";
	return words(local.replace(/\+.*$/, "").replace(/[._-]+/g, " ").replace(/\d+/g, " ")).map(capitalize).join(" ");
}

export function initialsOf(name) {
	const w = words(name);
	return (w.length > 1 ? w[0][0] + w.at(-1)[0] : (w[0] ?? "").slice(0, 2)).toUpperCase();
}

/** A steady color per person, from their email or name: the same person always gets the same avatar color. */
export function colorFor(key) {
	let h = 0;
	for (const ch of key) h = (h * 31 + ch.codePointAt(0)) >>> 0;
	return `hsl(${h % 360} 45% 42%)`;
}

/**
 * The signed-in person from what the backend gives: { fullName?, email?, photo? }. A name that's missing is worked out
 * from the email. Returns null when there isn't even an email or a name.
 * @returns {import("./contract.js").Person | null}
 */
export function personFrom(raw) {
	const email = validEmail(clean(raw?.email)) ? clean(raw.email).toLowerCase() : "";
	const fullName = clean(raw?.fullName) || nameFromEmail(email);
	if (!fullName && !email) return null;
	return {
		fullName,
		first: words(fullName)[0] ?? "",
		initials: initialsOf(fullName || email),
		email,
		photo: clean(raw?.photo) || null,
		color: colorFor(email || fullName),
	};
}

/** "team.acme-capital.co.uk" -> "Acme Capital"; "" for public mail domains or no email. */
export function orgNameFromEmail(email) {
	const domain = clean(email).toLowerCase().split("@")[1] ?? "";
	if (!domain || PUBLIC_DOMAINS.has(domain)) return "";
	const labels = domain.split(".");
	const tld2 = labels.length > 2 && labels.at(-2).length <= 3 ? 3 : 2;
	const main = labels.at(-tld2) ?? "";
	return words(main.replace(/[-_]+/g, " ")).map(capitalize).join(" ");
}

/**
 * The company: its configured name and logo first, else a name worked out from the person's email, else nothing.
 * @returns {import("./contract.js").Org}
 */
export function orgFrom(config, email) {
	return {
		name: clean(config?.name) || orgNameFromEmail(email),
		logo: clean(config?.logo) || null,
	};
}
