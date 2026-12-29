// The mock team service: who's around, direct messages, chats shared for a second look, and "checked by" stamps.
// No server: replies are scripted so the demo feels alive. In the real build this is a small team service next to the
// front door (it knows everyone from the Google sign-in); it never reaches into anyone's private workspace.

const later = (ms, fn) => setTimeout(fn, ms);

/** onChange(): something changed, re-render. onNotify({ title, body, chatId?, personId?, icon }): worth a ping. */
export function createTeam(people, { onChange, onNotify, chatTitle }) {
	const roster = people.map((p) => ({ ...p }));
	const threads = new Map(); // "dm:<personId>" | "chat:<chatId>" -> [{ from: "me" | personId | "system", text, at }]
	const viewers = new Map(); // chatId -> Set<personId>
	const checks = new Map(); // assistant message id -> { by, at, note }

	const person = (id) => roster.find((p) => p.id === id) ?? null;
	const thread = (key) => threads.get(key) ?? [];
	const post = (key, from, text, at = Date.now()) => {
		threads.set(key, [...thread(key), { from, text, at }]);
		onChange();
	};
	const viewersOf = (chatId) => [...(viewers.get(chatId) ?? [])].map(person).filter(Boolean);
	const setPresence = (id, presence) => {
		const p = person(id);
		if (p) p.presence = presence;
	};

	function replyText(p, text) {
		if (/thank/i.test(text)) return "Anytime!";
		if (/\?$/.test(text.trim())) return `Good question. From what I can see, pi's numbers line up with ${p.sees}.`;
		if (/send|share|file/i.test(text)) return "Got it. I'll grab it from the chat.";
		return "Got it, thanks.";
	}

	/** A direct message to one person. Away people answer later (never, in the demo). */
	function sendDirect(personId, text) {
		const p = person(personId);
		post(`dm:${personId}`, "me", text);
		if (!p) return;
		if (p.presence === "away") return later(700, () => post(`dm:${personId}`, "system", `${p.first} is away. They'll see this when they're back.`));
		later(2200, () => {
			const reply = replyText(p, text);
			post(`dm:${personId}`, personId, reply);
			onNotify({ title: `${p.first} replied`, body: reply, personId, icon: "chat" });
		});
	}

	/** A message in a shared chat's side thread; the first teammate viewing answers. */
	function sendInChat(chatId, text) {
		post(`chat:${chatId}`, "me", text);
		const [p] = viewersOf(chatId);
		if (!p) return;
		later(2000, () => {
			const reply = replyText(p, text);
			post(`chat:${chatId}`, p.id, reply);
			onNotify({ title: `${p.first} in “${chatTitle(chatId)}”`, body: reply, chatId, icon: "chat" });
		});
	}

	/** Share a chat (read-only) with a teammate; optionally ask them to check one answer. */
	function share(chatId, personId, { ask = false, answerId = null, note = "" } = {}) {
		const p = person(personId);
		if (!p) return;
		const set = viewers.get(chatId) ?? new Set();
		const already = set.has(personId);
		set.add(personId);
		viewers.set(chatId, set);
		post(`chat:${chatId}`, "system", `You shared this chat with ${p.name}. They can read it and talk with you here, nothing else.`);
		if (note) post(`chat:${chatId}`, "me", note);
		if (p.presence === "away") {
			later(800, () => post(`chat:${chatId}`, "system", `${p.first} is away. They'll get a ping and can look later.`));
			return;
		}
		if (!already) later(1300, () => { setPresence(personId, "viewing"); post(`chat:${chatId}`, "system", `${p.first} is looking at this chat now.`); });
		if (!ask) return;
		later(3200, () => post(`chat:${chatId}`, personId, "Looking now."));
		later(6400, () => {
			if (answerId) checks.set(answerId, { by: personId, at: Date.now(), note: p.checkNote });
			post(`chat:${chatId}`, personId, p.checkNote);
			onNotify({ title: `${p.first} checked pi's answer`, body: p.checkNote, chatId, icon: "shieldCheck" });
		});
	}

	function seedDirect(personId, from, text, minutesAgo) {
		post(`dm:${personId}`, from, text, Date.now() - minutesAgo * 60000);
	}

	/** Who to ask about an answer that used these tools: the first one who knows them (ledger answers before risk ones), else anyone. */
	function suggest(tools) {
		const used = new Set(tools);
		const order = ["ledger", "risk", "trading", "clients"];
		const tool = order.find((t) => used.has(t));
		return (tool && roster.find((p) => (p.knows ?? []).includes(tool))) ?? roster.find((p) => !(p.knows ?? []).length) ?? roster[0] ?? null;
	}

	return {
		people: () => roster,
		suggest,
		person,
		thread,
		viewersOf,
		checkOf: (answerId) => checks.get(answerId) ?? null,
		directThreads: () => roster.map((p) => ({ person: p, messages: thread(`dm:${p.id}`) })).filter((t) => t.messages.length),
		sendDirect,
		sendInChat,
		share,
		seedDirect,
	};
}
