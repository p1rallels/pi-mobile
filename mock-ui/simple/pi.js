// pi, the assistant as a character: a little moss sprite with a leaf hat; its two stubby legs make the π.
// Colors come from the palette CSS variables (--pi-*), moods from data-mood, motion from pi.css.

export const PI_MOODS = ["idle", "wave", "think", "work", "wait", "happy", "oops", "sleep"];

export const PI_LINES = [
	"Hehe, that tickles.",
	"I never trade or move money. Promise.",
	"I always ask before I change a doc, and you can undo it.",
	"Every number I give you says where it came from.",
	"Psst… tap one of the starters below to see what I can do.",
	"I live in your private workspace. It's cozy in here.",
	"You can change my colors in Settings.",
	"I'm a little moss sprite. My legs make a π. See?",
	"Okay okay, back to work?",
];

let uid = 0;
const star = (x, y, s) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0-6L1.6-1.6L6 0L1.6 1.6L0 6L-1.6 1.6L-6 0L-1.6-1.6Z"/>`;

const svgMarkup = (id) => `
<svg viewBox="0 0 120 120" focusable="false">
	<defs>
		<radialGradient id="${id}" cx="36%" cy="30%" r="78%">
			<stop class="pi-g0" offset="0"/><stop class="pi-g1" offset="0.62"/><stop class="pi-g2" offset="1"/>
		</radialGradient>
	</defs>
	<ellipse class="pi-shadow" cx="60" cy="113" rx="25" ry="4"/>
	<g class="pi-float"><g class="pi-squish">
		<g class="pi-legs">
			<path d="M48 93C47.5 100 46.5 105.5 44.2 108.8C47 111.6 52 111.2 53.2 108C53.8 104 54 99 54.2 93Z"/>
			<path d="M66 93C66 99.5 67 104.6 70 107.8C73 110.8 78.4 110 80.4 106C77.2 106 74.3 103 72.6 93Z"/>
		</g>
		<path class="pi-body" fill="url(#${id})" d="M60 36C83 36 98 53 98 73C98 91 82 99 60 99C38 99 22 91 22 73C22 53 37 36 60 36Z"/>
		<ellipse class="pi-gloss" cx="45" cy="52" rx="11" ry="6" transform="rotate(-24 45 52)"/>
		<g class="pi-leaf">
			<path class="pi-stem" d="M61 33C62.2 28 60.4 24 57 21"/>
			<path class="pi-leaf-blade" d="M23 37.5C35 25 81 22 99 31C87 41.5 44 45.5 23 37.5Z"/>
			<path class="pi-vein" d="M28 36.6C47 32.4 71 29.6 94 31"/>
		</g>
		<g class="pi-face">
			<g class="pi-look"><g class="pi-eyes">
				<g class="pi-eye-open">
					<ellipse cx="47" cy="68" rx="5" ry="6.5"/><ellipse cx="73" cy="68" rx="5" ry="6.5"/>
					<circle class="pi-glint" cx="49" cy="65.4" r="1.9"/><circle class="pi-glint" cx="75" cy="65.4" r="1.9"/>
					<circle class="pi-glint small" cx="45.6" cy="71" r="0.9"/><circle class="pi-glint small" cx="71.6" cy="71" r="0.9"/>
				</g>
				<g class="pi-eye-happy"><path d="M41.5 69.5Q47 62.5 52.5 69.5"/><path d="M67.5 69.5Q73 62.5 78.5 69.5"/></g>
				<g class="pi-eye-closed"><path d="M42 68.5Q47 72 52 68.5"/><path d="M68 68.5Q73 72 78 68.5"/></g>
			</g></g>
			<ellipse class="pi-cheek" cx="36" cy="78" rx="6.5" ry="3.8"/><ellipse class="pi-cheek" cx="84" cy="78" rx="6.5" ry="3.8"/>
			<path class="pi-m pi-m-smile" d="M55.5 77.5Q60 82 64.5 77.5"/>
			<path class="pi-m pi-m-open" d="M54.5 77Q60 85.5 65.5 77Z"/>
			<ellipse class="pi-m pi-m-o" cx="60" cy="79.2" rx="2.7" ry="3.2"/>
			<path class="pi-m pi-m-wobble" d="M54.5 79.5q2.75-2.6 5.5 0q2.75 2.6 5.5 0"/>
		</g>
		<g class="pi-arm pi-arm-l"><ellipse cx="23" cy="77" rx="6.2" ry="8.6" transform="rotate(24 23 77)"/></g>
		<g class="pi-arm pi-arm-r"><ellipse cx="97" cy="77" rx="6.2" ry="8.6" transform="rotate(-24 97 77)"/></g>
		<path class="pi-sweat" d="M92 47C95 52 96.2 55.4 93.7 57.6C91.2 59.8 87.8 57 89.4 53.6Z"/>
	</g></g>
	<g class="pi-think"><circle cx="96" cy="30" r="2.6"/><circle cx="103" cy="21.5" r="3.4"/><circle cx="111" cy="12" r="4.3"/></g>
	<g class="pi-ask"><circle cx="102" cy="18" r="11"/><text x="102" y="23.2" text-anchor="middle">?</text></g>
	<g class="pi-spark">${star(103, 32, 1)}${star(16, 44, 0.7)}${star(96, 12, 0.55)}</g>
	<g class="pi-zzz"><text x="90" y="32">z</text><text x="99" y="20">z</text></g>
	<path class="pi-heart" d="M60 24C60 24 52 18.5 52 13.5C52 10.5 54.4 8.6 56.8 8.6C58.4 8.6 59.4 9.6 60 10.8C60.6 9.6 61.6 8.6 63.2 8.6C65.6 8.6 68 10.5 68 13.5C68 18.5 60 24 60 24Z"/>
</svg>`;

/** A pi character node. `seed` (ms) offsets the idle loops so several pis don't move in lockstep. */
export function makePi({ size = 32, mood = "idle", still = false, label = "", seed = 0 } = {}) {
	const node = document.createElement("span");
	node.className = `pi${still ? " still" : ""}`;
	node.dataset.mood = PI_MOODS.includes(mood) ? mood : "idle";
	node.style.setProperty("--pi-size", `${size}px`);
	// Negative delay = the global clock, so a re-rendered pi continues its loop instead of restarting it.
	node.style.setProperty("--pi-phase", `${-Math.round(performance.now() + seed)}ms`);
	node.innerHTML = svgMarkup(`pi-grad-${++uid}`);
	if (label) {
		node.setAttribute("role", "img");
		node.setAttribute("aria-label", label);
	} else node.setAttribute("aria-hidden", "true");
	return node;
}

export const setMood = (node, mood) => {
	node.dataset.mood = PI_MOODS.includes(mood) ? mood : "idle";
};

const boopTimers = new WeakMap();
/** A squish and a little heart. */
export function boop(node) {
	node.classList.remove("boop");
	void node.getBoundingClientRect();
	node.classList.add("boop");
	clearTimeout(boopTimers.get(node));
	boopTimers.set(node, setTimeout(() => node.classList.remove("boop"), 950));
}

/** pi's eyes follow the pointer. Returns a stop function; also stops by itself once the node leaves the page. */
export function followCursor(node, max = 3.2) {
	const look = node.querySelector(".pi-look");
	let raf = 0;
	let x = 0;
	let y = 0;
	const apply = () => {
		raf = 0;
		if (!node.isConnected) return stop();
		const r = node.getBoundingClientRect();
		const dx = x - (r.left + r.width / 2);
		const dy = y - (r.top + r.height * 0.56);
		const d = Math.hypot(dx, dy) || 1;
		const k = Math.min(1, d / 280);
		look.style.transform = `translate(${((dx / d) * max * k).toFixed(2)}px, ${((dy / d) * max * k).toFixed(2)}px)`;
	};
	const onMove = (e) => {
		x = e.clientX;
		y = e.clientY;
		if (!raf) raf = requestAnimationFrame(apply);
	};
	function stop() {
		removeEventListener("pointermove", onMove);
		cancelAnimationFrame(raf);
	}
	addEventListener("pointermove", onMove, { passive: true });
	return stop;
}
