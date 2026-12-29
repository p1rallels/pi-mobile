// Notifications: an in-app list behind the bell, plus browser notifications when the tab isn't in front.

export const browserSupport = () => ("Notification" in window ? Notification.permission : "unsupported");

export async function askBrowserPermission() {
	if (!("Notification" in window)) return "unsupported";
	if (Notification.permission !== "default") return Notification.permission;
	return Notification.requestPermission();
}

/** browserOn(): the person turned browser pings on. onOpen(item): open what the ping is about. onChange(): re-render. */
export function createNotifier({ browserOn, onOpen, onChange, icon }) {
	let items = [];
	let seq = 0;

	function toBrowser(item, force = false) {
		if (!browserOn() || browserSupport() !== "granted") return;
		if (!force && !document.hidden && document.hasFocus()) return;
		const n = new Notification(item.title, { body: item.body, tag: `pi-${item.id}`, icon });
		n.onclick = () => {
			window.focus();
			open(item);
			n.close();
		};
	}

	function push({ title, body = "", chatId = null, personId = null, icon: kind = "bell", read = false, at = Date.now() }) {
		const item = { id: ++seq, title, body, chatId, personId, icon: kind, at, read };
		items = [item, ...items].slice(0, 50);
		if (!read) toBrowser(item);
		onChange();
		return item;
	}

	function open(item) {
		item.read = true;
		onChange();
		onOpen(item);
	}

	return {
		push,
		open,
		items: () => items,
		unread: () => items.filter((i) => !i.read).length,
		markAllRead: () => {
			items.forEach((i) => (i.read = true));
			onChange();
		},
		test: () => toBrowser({ id: 0, title: "Notifications are on", body: "pi will ping you here when it needs you or finishes a task." }, true),
	};
}
