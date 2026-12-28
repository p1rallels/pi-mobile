// Fake data and scripted answers for the simple-layout mock. Nothing here talks to a server: every number is sample data.

// Everything here is made up: a demo company and person, and generic names for the company systems pi reads from.
export const ORG = { name: "Example Co", logo: null };
export const USER = { name: "Alex", fullName: "Alex Rivera", initials: "AR", email: "alex@example.com" };

const P = (d, extra = "") => `<path d="${d}"${extra}/>`;
export const ICONS = {
	plus: P("M12 5v14M5 12h14"),
	undo: P("M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3"),
	grid: P("M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"),
	plug: P("M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"),
	terminal: P("M4 17l6-5-6-5M12 19h8"),
	search: P("M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM21 21l-4.3-4.3"),
	settings: P("M4 7h16M4 17h16") + P("M9 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM15 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4z", ' fill="var(--bg-elev)"'),
	menu: P("M4 6h16M4 12h16M4 18h16"),
	panel: P("M3 5h18v14H3zM15 5v14"),
	x: P("M6 6l12 12M18 6L6 18"),
	paperclip: P("M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"),
	send: P("M12 19V5M5 12l7-7 7 7"),
	stop: P("M7 7h10v10H7z", ' fill="currentColor"'),
	check: P("M5 12l5 5L20 7"),
	chevron: P("M6 9l6 6 6-6"),
	chevronRight: P("M9 6l6 6-6 6"),
	file: P("M14 3H6v18h12V7zM14 3v4h4"),
	download: P("M12 4v12M6 10l6 6 6-6M4 20h16"),
	copy: P("M9 9h11v11H9zM5 15H4V4h11v1"),
	retry: P("M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5"),
	thumbUp: P("M7 11v9H4v-9zM7 11l4-8a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 17.8 20H7"),
	thumbDown: P("M17 13V4h3v9zM17 13l-4 8a2 2 0 0 1-3-2l1-5H5a2 2 0 0 1-2-2.3l1.2-6A2 2 0 0 1 6.2 4H17"),
	wallet: P("M3 7h18v12H3zM3 7l3-3h12M16 13h2"),
	scale: P("M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0zM8 21h8"),
	list: P("M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"),
	shield: P("M12 3l8 3v6c0 5-3.5 8-8 9c-4.5-1-8-4-8-9V6z"),
	table: P("M3 5h18v14H3zM3 10h18M3 15h18M9 5v14"),
	fileText: P("M14 3H6v18h12V7zM14 3v4h4M9 13h6M9 17h6"),
	clock: P("M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7v5l3 2"),
	lock: P("M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3"),
	compare: P("M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"),
	at: P("M16 12a4 4 0 1 1-8 0a4 4 0 1 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1"),
	external: P("M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"),
	alert: P("M12 3l10 18H2zM12 10v4M12 17h.01"),
	order: P("M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"),
	sparkle: P("M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"),
	folder: P("M3 6h6l2 2h10v11H3z"),
};

export function icon(name, cls = "ic") {
	return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
}

/** kind: data = company databases, read-only and always on (pi queries them through our APIs); app = acts as the person,
 * needs their sign-in. status: connected | signin */
// Company data: always connected for everyone, so it is never shown as a connection. Still named in steps so people
// can see where a number came from.
const SOURCES = [
	{ id: "risk", name: "Risk system", short: "R", color: "#6d5bd0" },
	{ id: "ledger", name: "Trade ledger", short: "L", color: "#c0662a" },
	{ id: "trading", name: "Trading system", short: "T", color: "#2b6cb0" },
	{ id: "clients", name: "Client directory", short: "D", color: "#2f855a" },
];

// Each person's own accounts: signed in one by one, acting as that person, asking before any change.
export const CONNECTIONS = [
	{
		id: "google", provider: "Google", name: "Google Workspace", short: "G", color: "#1a73e8", what: "Docs, Sheets, Slides & Drive",
		status: "signin", access: "Asks before any change", checked: null,
		can: ["Open your Docs, Sheets and Drive files", "Update a Sheet or Doc (asks you first)", "Save files to your Drive"],
	},
	{
		id: "microsoft", provider: "Microsoft", name: "Microsoft 365", short: "M", color: "#d83b01", what: "Word, Excel, PowerPoint & OneDrive",
		status: "signin", access: "Asks before any change", checked: null,
		can: ["Open your Word, Excel and PowerPoint files in OneDrive or SharePoint", "Update a workbook or document (asks you first)", "Save files to your OneDrive"],
	},
];

export const TOOL_META = {
	...Object.fromEntries([...SOURCES, ...CONNECTIONS].map((c) => [c.id, c])),
	files: { id: "files", name: "Your files", short: "F", color: "#64748b" },
};

export const AGENTS = [
	{ id: "balance", kind: "Agent", icon: "wallet", name: "Client balance", uses: ["clients", "risk"],
		desc: "See what a client holds right now, with values in USD.", example: "What does Acme Capital hold right now?" },
	{ id: "owe", kind: "Agent", icon: "scale", name: "What we owe", uses: ["clients", "ledger"],
		desc: "Net amounts owed to or by a client for any dates, ready as a CSV.", example: "What do we owe Acme Capital for this week?" },
	{ id: "sheet", kind: "Skill", icon: "table", name: "Update a Google Sheet", uses: ["google", "ledger"],
		desc: "Fill in or fix rows in a Sheet. Shows you every change first.", example: "Update the Q4 client fees sheet with this week's volumes" },
	{ id: "excel", kind: "Skill", icon: "table", name: "Update an Excel file", uses: ["microsoft", "ledger"],
		desc: "Fill in or fix rows in a workbook in OneDrive or SharePoint. Shows you every change first.", example: "Update the client fees workbook in OneDrive with this week's volumes" },
	{ id: "pdf", kind: "Skill", icon: "fileText", name: "Edit a PDF", uses: ["files"],
		desc: "Change names, dates or text in a PDF. Your original is kept.", example: "Edit a PDF" },
	{ id: "trades", kind: "Agent", icon: "list", name: "Trade lookup", uses: ["ledger", "trading"],
		desc: "Find a client's trades and fills for a day or a date range.", example: "Show Orion Trading's trades from yesterday" },
	{ id: "reconcile", kind: "Agent", icon: "compare", name: "Reconcile a client", uses: ["clients", "ledger", "risk"],
		desc: "Compare what the trade ledger says we owe with the risk system's balances and flag gaps.", example: "Reconcile Acme Capital: does the ledger match the risk system?" },
	{ id: "order", kind: "Skill", icon: "order", name: "Order status", uses: ["trading"],
		desc: "Where an order stands in the trading system: filled, partly filled or open.", example: "What's the status of order 8b3751f7?" },
	{ id: "hedge", kind: "Skill", icon: "shield", name: "Hedge check", uses: ["ledger"],
		desc: "Which liquidity provider a client trade was hedged with.", example: "Which LP hedged Blue Harbor's BTC trade today?" },
];

export const HOME_CARDS = ["balance", "owe", "sheet", "pdf"];

// ---------- sample numbers ----------

const PRICES = { BTC: 98250, ETH: 3412, SOL: 182.4, USDT: 1, USDC: 1, BRL: 0.1628 };
const HOLDINGS = {
	"Acme Capital": { id: "100716", entity: "Example Holdings LLC", account: "729", assets: { BTC: 12.4831, ETH: 214.5, USDT: 482310.55, USDC: 120000, BRL: 1250000 } },
	"Blue Harbor": { id: "100842", entity: "Example Holdings BVI", account: "741", assets: { BTC: 3.2104, SOL: 5400, USDT: 96200 } },
	"Orion Trading": { id: "100903", entity: "Example Holdings LLC", account: "766", assets: { ETH: 88.25, USDC: 315000, BRL: 420000 } },
};
const CLIENTS = Object.keys(HOLDINGS);

export function findClient(text) {
	const t = text.toLowerCase();
	return CLIENTS.find((c) => t.includes(c.toLowerCase()) || t.includes(c.split(" ")[0].toLowerCase())) ?? null;
}

const num = (v, dp = 2) => v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const usd = (v) => `$${num(v, 0)}`;
const dp = (asset) => (["BTC", "ETH"].includes(asset) ? 4 : 2);
const nowUtc = () => new Date().toISOString().slice(11, 16) + " UTC";

function weekRange() {
	const now = new Date();
	const monday = new Date(now);
	monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
	const f = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
	const label = monday.getMonth() === now.getMonth() ? `${f(monday)}–${now.getDate()}` : `${f(monday)}–${f(now)}`;
	return { label, file: `${monday.toISOString().slice(0, 10)}_${now.toISOString().slice(0, 10)}` };
}

function csvBlob(rows) {
	return new Blob([rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n"], { type: "text/csv" });
}

/** A real one-page PDF, built in the browser, so the download opens. */
function pdfBlob(lines) {
	const esc = (s) => s.replace(/[\\()]/g, (m) => `\\${m}`);
	const content = ["BT", "/F1 13 Tf", "72 740 Td", "20 TL", ...lines.flatMap((l, i) => (i ? ["T*", `(${esc(l)}) Tj`] : [`(${esc(l)}) Tj`])), "ET"].join("\n");
	const objs = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
	];
	let out = "%PDF-1.4\n";
	const offsets = objs.map((o, i) => {
		const at = out.length;
		out += `${i + 1} 0 obj\n${o}\nendobj\n`;
		return at;
	});
	const xref = out.length;
	out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
	out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return new Blob([out], { type: "application/pdf" });
}

// ---------- scripted answers ----------
// A scenario is { id, title, plan?, pending?, events[] }. Event types the app understands:
// progress {i}: plan item i is running, the ones before it done (i = plan.length: all done)
// step {tool, run, done, detail, raw, ms, slow?}: one piece of work, shown as a plain-language line
// text {md} · table {cols, rows, num?: [col indexes right-aligned], flag?: row index} · source {text}
// file {name, size, make()} · choices {options} · attach {accept, sample}
// approval {title, desc, cols, rows, approve: events, cancel: events} · connect {tool, why}

const thoroughStep = (ctx) =>
	ctx.thorough ? [{ t: "step", tool: null, run: "Double-checking the numbers…", done: "Double-checked the numbers", detail: "Re-added every total and compared it with the source.", raw: "verify(totals)", ms: 1300 }] : [];

const askClient = (what) => ({
	id: what, title: "New chat", pending: what,
	events: [
		{ t: "text", md: "Sure. Which client?" },
		{ t: "choices", options: CLIENTS },
	],
});

function balance(ctx) {
	const client = ctx.client;
	if (!client) return askClient("balance");
	const h = HOLDINGS[client];
	const rows = Object.entries(h.assets).map(([a, q]) => [a, num(q, dp(a)), usd(q * PRICES[a])]);
	const total = Object.entries(h.assets).reduce((s, [a, q]) => s + q * PRICES[a], 0);
	return {
		id: "balance", title: `${client} balances`,
		plan: ["Find the client", "Get balances from the risk system", "Add up the values", "Write the answer"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "clients", run: `Finding ${client} in the client directory…`, done: `Found ${client} in the client directory`, detail: `Client ${h.id} · ${h.entity} · account ${h.account}`, raw: `clients.lookup(name="${client}")`, ms: 900 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "risk", run: "Getting balances from the risk system…", done: "Got balances from the risk system", detail: `Account ${h.account} · ${rows.length} assets · as of ${nowUtc()}`, raw: `risk.balances(account=${h.account})`, ms: 1100, slow: ctx.firstRisk ? "The risk system is slow right now. Trying again…" : null },
			{ t: "progress", i: 2 },
			{ t: "step", tool: null, run: "Adding up the values…", done: "Added up the values in USD", detail: "Prices from the risk system's last mark.", raw: "sum(qty * mark_px)", ms: 600 },
			...thoroughStep(ctx),
			{ t: "progress", i: 3 },
			{ t: "text", md: `${client} holds **${usd(total)}** in total right now. Here's the breakdown:` },
			{ t: "table", cols: ["Asset", "Amount", "Value (USD)"], rows: [...rows, ["Total", "", usd(total)]], num: [1, 2], total: true },
			{ t: "source", text: `From the risk system · account ${h.account} · as of today ${nowUtc()}` },
			{ t: "progress", i: 4 },
			{ t: "choices", options: [`Compare with what the trade ledger says we owe ${client}`, `What do we owe ${client} this week?`] },
		],
	};
}

function owe(ctx) {
	const client = ctx.client;
	if (!client) return askClient("owe");
	const wk = weekRange();
	const lines = [
		["USDT", "14", "48,210.55", "We pay them"],
		["BTC", "9", "0.8500", "They pay us"],
		["BRL", "3", "152,000.00", "We pay them"],
	];
	return {
		id: "owe", title: `What we owe ${client} (${wk.label})`,
		plan: ["Find the client", "Pull this week's trades from the trade ledger", "Net the amounts by currency", "Make a CSV"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "clients", run: `Finding ${client} in the client directory…`, done: `Found ${client} in the client directory`, detail: `Client ${HOLDINGS[client].id} · ${HOLDINGS[client].entity}`, raw: `clients.lookup(name="${client}")`, ms: 800 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "ledger", run: `Pulling trades from the trade ledger (${wk.label})…`, done: "Pulled 26 trades from the trade ledger", detail: `${wk.label} · shown from the client's side`, raw: `ledger.query(counterparty=${HOLDINGS[client].id}, from=…, to=…)`, ms: 1300 },
			{ t: "progress", i: 2 },
			{ t: "step", tool: null, run: "Netting amounts by currency…", done: "Netted amounts by currency", detail: "Buys minus sells, per currency.", raw: "net_by_currency(trades)", ms: 700 },
			...thoroughStep(ctx),
			{ t: "progress", i: 3 },
			{ t: "text", md: `Across **26 trades** this week (${wk.label}): we owe ${client} **48,210.55 USDT** and **152,000 BRL**, and they owe us **0.85 BTC**.` },
			{ t: "table", cols: ["Currency", "Trades", "Net amount", "Who pays"], rows: lines, num: [1, 2] },
			{ t: "source", text: `From the trade ledger · ${wk.label} · as of ${nowUtc()}` },
			{ t: "file", name: `${client.toLowerCase().replace(/ /g, "-")}-owed-${wk.file}.csv`, size: 1840,
				make: () => csvBlob([["Currency", "Trades", "Net amount", "Who pays"], ...lines, [], ["Sample data from the pi-web mock"]]) },
			{ t: "progress", i: 4 },
			{ t: "choices", options: ["Show the trades behind this", "Send this to a Google Sheet"] },
		],
	};
}

function trades(ctx) {
	const client = ctx.client ?? "Orion Trading";
	const rows = [
		["09:14", "ETH/USDC", "Bought", "40.0000", "3,401.20"],
		["10:02", "BTC/USDC", "Sold", "1.2500", "98,105.00"],
		["11:47", "USDT/BRL", "Bought", "250,000.00", "6.1420"],
		["14:30", "ETH/USDC", "Sold", "12.5000", "3,418.75"],
		["16:05", "BTC/USDC", "Bought", "0.7500", "98,260.50"],
	];
	return {
		id: "trades", title: `${client} trades`,
		plan: ["Find the client", "Get trades from the trade ledger", "Check fills in the trading system", "Write the answer"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "clients", run: `Finding ${client} in the client directory…`, done: `Found ${client} in the client directory`, detail: `Client ${HOLDINGS[client]?.id ?? "100903"}`, raw: `clients.lookup(name="${client}")`, ms: 700 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "ledger", run: "Getting trades from the trade ledger…", done: "Got 5 trades from the trade ledger", detail: "Yesterday, 00:00–24:00 UTC", raw: "ledger.query(trades, yesterday)", ms: 1100 },
			{ t: "progress", i: 2 },
			{ t: "step", tool: "trading", run: "Checking fills in the trading system…", done: "All 5 fills match the trading system", detail: "Average prices include fees", raw: "trading.orders(…)", ms: 900 },
			...thoroughStep(ctx),
			{ t: "progress", i: 3 },
			{ t: "text", md: `${client} made **5 trades** yesterday. Sides are shown from the client's point of view.` },
			{ t: "table", cols: ["Time (UTC)", "Pair", "Client", "Amount", "Price"], rows, num: [3, 4] },
			{ t: "source", text: "From the trade ledger, fills checked against the trading system" },
			{ t: "progress", i: 4 },
		],
	};
}

function order(ctx) {
	const id = (/\b[0-9a-f]{6,}\b/i.exec(ctx.text) ?? ["8b3751f7"])[0];
	return {
		id: "order", title: `Order ${id}`,
		plan: ["Look up the order in the trading system", "Write the answer"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "trading", run: `Looking up order ${id} in the trading system…`, done: `Found order ${id} in the trading system`, detail: "Read only: pi can't change or cancel orders", raw: `trading.order/${id}`, ms: 1000 },
			{ t: "progress", i: 1 },
			{ t: "text", md: `Order **${id}** is **filled**: 2 BTC bought at an average of 98,231.40 USDC.` },
			{ t: "table", cols: ["", ""], rows: [["Status", "Filled"], ["Filled", "2.0000 of 2.0000 BTC"], ["Average price", "98,231.40 USDC (fees included)"], ["Venue", "Binance"], ["Last update", `today ${nowUtc()}`]], head: false },
			{ t: "source", text: "From the trading system" },
			{ t: "progress", i: 2 },
		],
	};
}

function hedge(ctx) {
	const client = ctx.client ?? "Blue Harbor";
	return {
		id: "hedge", title: `${client} hedge check`,
		plan: ["Find the client trade", "Find the matching hedge", "Write the answer"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "ledger", run: `Finding ${client}'s BTC trade in the trade ledger…`, done: `Found ${client}'s BTC trade`, detail: "Bought 1.5 BTC at 10:42 UTC", raw: "ledger.trade_lookup", ms: 900 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "ledger", run: "Finding the matching hedge…", done: "Found the hedge with Provider A", detail: "Linked through the hedge order", raw: "ledger.hedge_for(trade)", ms: 1000 },
			{ t: "progress", i: 2 },
			{ t: "text", md: `${client}'s BTC buy at 10:42 UTC (1.5 BTC) was hedged with **Provider A**: 1.5 BTC at 98,190.00, two seconds later.` },
			{ t: "source", text: "From the trade ledger" },
			{ t: "progress", i: 3 },
		],
	};
}

function reconcile(ctx) {
	const client = ctx.client;
	if (!client) return askClient("reconcile");
	return {
		id: "reconcile", title: `Reconcile ${client}`,
		plan: ["Find the client", "Get what the trade ledger says", "Get what the risk system says", "Compare the two"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "clients", run: `Finding ${client} in the client directory…`, done: `Found ${client} in the client directory`, detail: `Client ${HOLDINGS[client].id}`, raw: "clients.lookup", ms: 700 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "ledger", run: "Getting amounts from the trade ledger…", done: "Got amounts from the trade ledger", detail: "All trades to date, netted", raw: "ledger.query(net position)", ms: 1100 },
			{ t: "progress", i: 2 },
			{ t: "step", tool: "risk", run: "Getting balances from the risk system…", done: "Got balances from the risk system", detail: `Account ${HOLDINGS[client].account}`, raw: "risk.balances", ms: 1000 },
			{ t: "progress", i: 3 },
			{ t: "step", tool: null, run: "Comparing the two…", done: "Compared the ledger with the risk system", detail: "1 difference found", raw: "diff(ledger, risk)", ms: 600 },
			...thoroughStep(ctx),
			{ t: "progress", i: 4 },
			{ t: "text", md: "Everything matches except **BTC**: the trade ledger is **0.05 BTC** higher than the risk system. Most likely a trade is booked in the ledger that the risk system hasn't picked up yet." },
			{ t: "table", cols: ["Asset", "Ledger says", "Risk system says", "Difference"], rows: [["BTC", "12.5331", "12.4831", "0.0500"], ["ETH", "214.5000", "214.5000", "0"], ["USDT", "482,310.55", "482,310.55", "0"], ["BRL", "1,250,000.00", "1,250,000.00", "0"]], num: [1, 2, 3], flag: 0 },
			{ t: "source", text: `Trade ledger and risk system · as of ${nowUtc()}` },
			{ t: "choices", options: ["Show the BTC trades from today", `What does ${client} hold right now?`] },
		],
	};
}

function sheet(ctx) {
	return {
		id: "sheet", title: "Update Q4 client fees sheet",
		plan: ["Open the sheet", "Get this week's volumes", "Prepare the changes", "Wait for your OK", "Update the sheet"],
		events: [
			{ t: "connect", tool: "google", why: "to open and update the sheet as you" },
			{ t: "progress", i: 0 },
			{ t: "step", tool: "google", run: "Opening “Q4 client fees”…", done: "Opened “Q4 client fees” and read 24 rows", detail: "Tab: Fees", raw: "sheets.get(spreadsheet=Q4 client fees, range=Fees!A1:H25)", ms: 1000 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "ledger", run: "Getting this week's volumes from the trade ledger…", done: "Got this week's volumes from the trade ledger", detail: "3 clients traded this week", raw: "ledger.query(volume by client)", ms: 1100 },
			{ t: "progress", i: 2 },
			{ t: "step", tool: null, run: "Preparing the changes…", done: "Prepared 3 changes", detail: "Only the Weekly volume column changes", raw: "diff(sheet, volumes)", ms: 600 },
			{ t: "progress", i: 3 },
			{
				t: "approval",
				title: "Update 3 cells in “Q4 client fees”?", doc: "Q4 client fees", undo: "undoSheet",
				desc: "Tab: Fees. Nothing changes until you approve.",
				cols: ["Row", "Client", "Weekly volume now", "New value"],
				rows: [["12", "Acme Capital", "$4,120,000", "$4,388,150"], ["15", "Blue Harbor", "$910,400", "$1,002,775"], ["21", "Orion Trading", "(empty)", "$655,300"]],
				approve: [
					{ t: "progress", i: 4 },
					{ t: "step", tool: "google", run: "Updating the sheet…", done: "Updated 3 cells", detail: "Rows 12, 15 and 21", raw: "sheets.batchUpdate(3 cells)", ms: 900 },
					{ t: "progress", i: 5 },
					{ t: "text", md: "Done. The sheet is updated: [Open “Q4 client fees”](#demo-sheet)" },
				],
				cancel: [{ t: "text", md: "OK, I didn't change anything. The sheet is as it was." }],
			},
		],
	};
}

function excel(ctx) {
	return {
		id: "excel", title: "Update client fees workbook",
		plan: ["Open the workbook", "Get this week's volumes", "Prepare the changes", "Wait for your OK", "Update the workbook"],
		events: [
			{ t: "connect", tool: "microsoft", why: "to open and update the workbook as you" },
			{ t: "progress", i: 0 },
			{ t: "step", tool: "microsoft", run: "Opening “Client fees.xlsx” in OneDrive…", done: "Opened “Client fees.xlsx” and read 24 rows", detail: "Sheet: Fees · OneDrive › Finance", raw: "graph.workbook.range(Client fees.xlsx, Fees!A1:H25)", ms: 1000 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "ledger", run: "Getting this week's volumes from the trade ledger…", done: "Got this week's volumes from the trade ledger", detail: "3 clients traded this week", raw: "ledger.query(volume by client)", ms: 1100 },
			{ t: "progress", i: 2 },
			{ t: "step", tool: null, run: "Preparing the changes…", done: "Prepared 3 changes", detail: "Only the Weekly volume column changes", raw: "diff(workbook, volumes)", ms: 600 },
			{ t: "progress", i: 3 },
			{
				t: "approval",
				title: "Update 3 cells in “Client fees.xlsx”?", doc: "Client fees.xlsx", undo: "undoExcel",
				desc: "Sheet: Fees. Nothing changes until you approve.",
				cols: ["Row", "Client", "Weekly volume now", "New value"],
				rows: [["12", "Acme Capital", "$4,120,000", "$4,388,150"], ["15", "Blue Harbor", "$910,400", "$1,002,775"], ["21", "Orion Trading", "(empty)", "$655,300"]],
				approve: [
					{ t: "progress", i: 4 },
					{ t: "step", tool: "microsoft", run: "Updating the workbook…", done: "Updated 3 cells", detail: "Rows 12, 15 and 21. Older versions stay in OneDrive's version history", raw: "graph.workbook.range.patch(3 cells)", ms: 900 },
					{ t: "progress", i: 5 },
					{ t: "text", md: "Done. The workbook is updated: [Open “Client fees.xlsx”](#demo-excel)" },
				],
				cancel: [{ t: "text", md: "OK, I didn't change anything. The workbook is as it was." }],
			},
		],
	};
}

function pdf(ctx) {
	const file = ctx.attachments.find((a) => /\.pdf$/i.test(a.name)) ?? ctx.chatPdf;
	if (!file) {
		return {
			id: "pdf", title: "Edit a PDF", pending: "pdf",
			events: [
				{ t: "text", md: "Happy to. Which PDF? Attach it with **+** or drop it anywhere on this page." },
				{ t: "attach", accept: ".pdf", sample: { name: "Client agreement.pdf", size: 248000, type: "application/pdf" } },
			],
		};
	}
	const wantsChange = /(change|replace|update|fix|remove|fill|rename|both|date|name)/i.test(ctx.text);
	if (!wantsChange) {
		return {
			id: "pdf", title: `Edit ${file.name}`, pending: "pdf", pdf: file,
			events: [
				{ t: "step", tool: "files", run: `Reading ${file.name}…`, done: `Read ${file.name} (4 pages)`, detail: "Client agreement, 4 pages, 2 signature blocks", raw: `pdftotext "${file.name}"`, ms: 900 },
				{ t: "text", md: `Got it. What should I change in **${file.name}**?` },
				{ t: "choices", options: ["Change the client name to Acme Capital Ltd", "Update the date to today", "Both"] },
			],
		};
	}
	const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
	const out = file.name.replace(/\.pdf$/i, " (edited).pdf");
	return {
		id: "pdf", title: `Edit ${file.name}`, pdf: file,
		plan: ["Read the PDF", "Find what to change", "Make the changes", "Save a new copy"],
		events: [
			{ t: "progress", i: 0 },
			{ t: "step", tool: "files", run: `Reading ${file.name}…`, done: `Read ${file.name} (4 pages)`, detail: "4 pages", raw: `pdftotext "${file.name}"`, ms: 700 },
			{ t: "progress", i: 1 },
			{ t: "step", tool: "files", run: "Finding what to change…", done: "Found 2 places to change", detail: "Page 1 (client name) and page 4 (date)", raw: "search(name, date)", ms: 800 },
			{ t: "progress", i: 2 },
			{ t: "step", tool: "files", run: "Making the changes…", done: "Made the changes", detail: "Same fonts and layout as the original", raw: "qpdf + overlay", ms: 1100 },
			{ t: "progress", i: 3 },
			{ t: "step", tool: "files", run: "Saving a new copy…", done: "Saved a new copy. Your original is untouched.", detail: out, raw: `write "${out}"`, ms: 500 },
			{ t: "progress", i: 4 },
			{ t: "text", md: `Done. I changed 2 things:\n\n- Page 1, client name: “ACME CAP.” → “Acme Capital Ltd”\n- Page 4, date: “1 Dec 2026” → “${today}”` },
			{ t: "file", name: out, size: 251300, make: () => pdfBlob(["CLIENT AGREEMENT (sample)", "", "Client: Acme Capital Ltd", `Date: ${today}`, "", "Made by the pi-web mock with sample data."]) },
		],
	};
}

function fallback() {
	return {
		id: "fallback", title: "New chat",
		events: [
			{ t: "text", md: "This demo only has sample answers for a few tasks, so I can't answer that one yet. Try one of these:" },
			{ t: "choices", options: AGENTS.slice(0, 6).map((a) => a.example) },
		],
	};
}

/** Undo for an approved change to someone's document: puts the previous values back and marks the approval card. */
const undoChange = (tool, doc, link) => (ctx) => ({
	id: `undo-${tool}`, title: `Undo changes to “${doc}”`,
	events: [
		{ t: "step", tool, run: `Putting back the previous values in “${doc}”…`, done: "Put back the 3 previous values", detail: "Rows 12, 15 and 21 are as they were before",
			raw: `${tool === "google" ? "sheets.batchUpdate" : "graph.workbook.range.patch"}(3 cells, previous values)`, ms: 900 },
		{ t: "undone", block: ctx.undoBlock },
		{ t: "text", md: `Done. “${doc}” is back to how it was before my change. [Open “${doc}”](${link})` },
	],
});
const undoSheet = undoChange("google", "Q4 client fees", "#demo-sheet");
const undoExcel = undoChange("microsoft", "Client fees.xlsx", "#demo-excel");

const BY_ID = { balance, owe, trades, order, hedge, reconcile, sheet, excel, pdf, undoSheet, undoExcel };

/** Picks the scripted answer for a message: an open question first, then the chosen agent, then keywords. */
export function pickScenario(ctx) {
	const t = ctx.text.toLowerCase();
	const hasPdf = ctx.attachments.some((a) => /\.pdf$/i.test(a.name));
	const id =
		(ctx.pending && (ctx.pending !== "pdf" || hasPdf || ctx.chatPdf) ? ctx.pending : null) ??
		ctx.agent ??
		(hasPdf || /\bpdf\b/.test(t) ? "pdf" : null) ??
		(/(reconcile|compare|match)/.test(t) ? "reconcile" : null) ??
		(/(hedge|\blps?\b|liquidity)/.test(t) ? "hedge" : null) ??
		(/(excel|workbook|onedrive|sharepoint|xlsx)/.test(t) ? "excel" : null) ??
		(/(sheet|spreadsheet)/.test(t) ? "sheet" : null) ??
		(/(owe|owed|settle)/.test(t) ? "owe" : null) ??
		(/(hold|balance|position)/.test(t) ? "balance" : null) ??
		(/order/.test(t) ? "order" : null) ??
		(/(trade|fill)/.test(t) ? "trades" : null);
	const make = BY_ID[id];
	return make ? make({ ...ctx, client: findClient(ctx.text) ?? ctx.lastClient ?? null }) : fallback();
}

/** Past chats for the sidebar, played back instantly when the page loads. */
export const SEED = [
	{ title: null, daysAgo: 1, text: "What does Blue Harbor hold right now?", attachments: [] },
	{ title: null, daysAgo: 3, text: "What do we owe Orion Trading for this week?", attachments: [] },
	{ title: null, daysAgo: 6, text: "Fix the date in this agreement", attachments: [{ name: "NDA - Orion.pdf", size: 182000, type: "application/pdf" }] },
];
