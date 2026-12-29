// Picks the backend: ?backend=piweb (or localStorage "pi-simple.backend" = "piweb") for pi-web's real server on this
// origin, else the mock. The one place that knows which backends exist.
import { createMockBackend } from "./mock.js";
import { createPiWebBackend } from "./piweb.js";

const BACKENDS = { mock: createMockBackend, piweb: createPiWebBackend };

export function pickBackend() {
	let saved = null;
	try { saved = localStorage.getItem("pi-simple.backend"); } catch {}
	const kind = new URL(location.href).searchParams.get("backend") ?? saved ?? "mock";
	const make = BACKENDS[kind];
	if (!make) throw new Error(`Unknown backend "${kind}". Use one of: ${Object.keys(BACKENDS).join(", ")}`);
	return make();
}
