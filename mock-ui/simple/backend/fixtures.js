// Mock-only fixtures: the sample company data, scripted answers, teammates, models and accounts that backend/mock.js
// serves through the backend contract (backend/contract.js). The UI never imports this file; a real backend replaces it.
// Everything here is made up: generic names for the company systems pi reads from, sample clients and numbers.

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
	{
		id: "slack", provider: "Slack", name: "Slack", short: "S", color: "#4a154b", what: "Channels & messages",
		status: "signin", access: "Asks before posting", checked: null, channels: ["#ops", "#finance", "#client-service", "#general"],
		can: ["Find and summarize messages in your channels", "Draft a message (asks before posting)", "Share a file pi made"],
	},
];

/** How each tool looks in steps and badges (the plain-name table the real backend would serve). */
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

// Claude models pi can use, newest of each family. `pace` only slows or speeds up the demo; `thorough` adds double-checks.
export const MODELS = [
	{ id: "claude-fable-5-2", name: "Claude Fable 5.2", family: "Fable", version: "5.2", color: "#7d62c9", desc: "Most capable. For the hardest, longest tasks.", speed: 1, pace: 1.45, thorough: true },
	{ id: "claude-opus-5-5", name: "Claude Opus 5.5", family: "Opus", version: "5.5", color: "#c4623d", desc: "Deep thinker. Double-checks numbers before it answers.", speed: 2, pace: 1.25, thorough: true },
	{ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", family: "Sonnet", version: "5.5", color: "#b8862c", desc: "Great for most things. Quick and careful.", speed: 3, pace: 1, thorough: false, recommended: true },
	{ id: "claude-haiku-5-5", name: "Claude Haiku 5.5", family: "Haiku", version: "5.5", color: "#4f8fca", desc: "Quickest. Simple lookups and short answers.", speed: 4, pace: 0.7, thorough: false },
];
export const DEFAULT_MODEL = "claude-sonnet-5-5";

// Made-up teammates for the demo. presence: "with-pi" | "online" | "away" | "viewing"; knows: the tools whose answers they can check.
export const TEAM = [
	{ id: "sophia", name: "Sophia Park", first: "Sophia", initials: "SP", role: "Operations", color: "#7c5cd6", presence: "with-pi",
		knows: ["risk", "trading"], sees: "the risk system", checkNote: "Matches what I see in the risk system. Marked it checked." },
	{ id: "gaby", name: "Gaby Ruiz", first: "Gaby", initials: "GR", role: "Finance", color: "#2f8f6b", presence: "online",
		knows: ["ledger"], sees: "the trade ledger", checkNote: "Same total in the trade ledger. Looks right to me." },
	{ id: "enrique", name: "Enrique Soto", first: "Enrique", initials: "ES", role: "Client service", color: "#d0743c", presence: "away",
		knows: ["clients"], sees: "the client directory", checkNote: "The client details look right." },
	{ id: "irais", name: "Irais Luna", first: "Irais", initials: "IL", role: "Tech help", color: "#3a7bd5", presence: "with-pi",
		knows: [], sees: "the system logs", checkNote: "Nothing odd on the tech side. All good." },
];

// Plain-language meanings for words in pi's answers. Tap a dotted word to see one.
export const GLOSSARY = [
	{ term: "hedge", re: /\bhedg(?:e|ed|es|ing)\b/i, def: "A trade we make with a provider to cover a client's trade, so a price move doesn't cost us money." },
	{ term: "LP", re: /\b(?:LPs?|liquidity providers?)\b/, def: "Liquidity provider: a bank or exchange we trade with to cover (hedge) client trades." },
	{ term: "net", re: /\bnet\b/i, def: "What's left after adding up everything owed both ways. One number instead of many." },
	{ term: "mark", re: /\b(?:last )?mark\b/i, def: "The latest price the risk system uses to value a holding." },
	{ term: "fill", re: /\bfill(?:s|ed)?\b/i, def: "The part of an order that actually traded, at a price." },
	{ term: "USDT", re: /\bUSDT\b/, def: "Tether: a stablecoin meant to stay worth one US dollar." },
	{ term: "USDC", re: /\bUSDC\b/, def: "USD Coin: a stablecoin meant to stay worth one US dollar." },
	{ term: "reconcile", re: /\breconcil(?:e|ed|es|ing|iation)\b/i, def: "Comparing two records of the same thing and explaining any gap between them." },
	{ term: "spread", re: /\bspread\b/i, def: "The gap between the buy and sell price. Part of how we earn on a trade." },
	{ term: "settle", re: /\bsettl(?:e|ed|es|ing|ement)\b/i, def: "When the money or crypto actually moves after a trade." },
];

// Repeat tasks the server runs for you (needs a scheduler in the real build).
export const ROUTINES = [
	{ id: "docs", title: "Missing documents", when: "8:00 AM", status: "done", notify: true,
		result: "2 clients are missing documents: Blue Harbor (proof of address) and Orion Trading (signed fee schedule)." },
	{ id: "handover", title: "End-of-day handover", when: "4:00 PM", status: "scheduled", notify: false,
		result: "Runs at 4:00 PM: open trades, what we owe each client, and anything waiting on you." },
];
