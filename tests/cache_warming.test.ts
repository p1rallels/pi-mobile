import { afterEach, describe, expect, test } from "bun:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { readFile } from "node:fs/promises";
import type { SseEvent } from "../src/types.ts";
import { cleanupAgentDirs, startFauxSession, waitFor } from "./support/faux_runtime.ts";

afterEach(cleanupAgentDirs);

const isWarm = (event: SseEvent): boolean => event.type === "agent_event" && event.event.type === "entry_appended" && event.event.entry.type === "usage";

/**
 * pi 1.5.1 keeps an eligible prompt cache warm between runs ("cacheWarming": "idle", now the default): the cache warmer
 * replays the last request with a one-token cap and appends a usage entry, outside any run.
 */
describe("idle cache warming", () => {
	test("a warm between runs leaves the session idle and its activity time alone, moves its totals and draws nothing", async () => {
		// a pricey cache a 1 s refresh pays for: an 11 s lifetime is the shortest pi warms (refresh at ttl - 10 s)
		const session = await startFauxSession([], {
			faux: { models: [{ id: "faux-cached", cost: { input: 100_000, output: 0, cacheRead: 0, cacheWrite: 100_000 } }] },
		});
		const { runtime, sessionId, clientId, events, faux } = session;
		faux.models[0].promptCache = { short: 11 };
		faux.setResponses([fauxAssistantMessage("hello"), fauxAssistantMessage("warm")]);

		await runtime.handleCommand(sessionId, { type: "prompt", clientId, text: "hi" });
		await waitFor(() => runtime.getHealth().busySessions === 0 && runtime.getSessionState(sessionId).messages.length === 2);
		const activityAfterRun = runtime.sessionRoom().running[0]!.lastActivityAtMs;
		const tokensAfterRun = runtime.getSessionState(sessionId).stats?.tokens.total ?? 0;

		await waitFor(() => events.some(isWarm), 5_000);
		const warmAt = events.findIndex(isWarm);
		await waitFor(() => events.slice(warmAt).some((event) => event.type === "state_patch"));

		expect(runtime.getHealth().busySessions).toBe(0);
		expect(runtime.canvasStatus()).toEqual([expect.objectContaining({ id: sessionId, working: false })]);
		expect(events.slice(warmAt).filter((event) => event.type === "state_patch").map((event) => event.type === "state_patch" && event.patch.isStreaming)).not.toContain(true);
		expect(runtime.sessionRoom().running[0]!.lastActivityAtMs).toBe(activityAfterRun);
		expect(runtime.getSessionState(sessionId).stats?.tokens.total ?? 0).toBeGreaterThan(tokensAfterRun);
		expect(runtime.getSessionState(sessionId).messages.map((message) => message.role)).toEqual(["user", "assistant"]);
		expect(runtime.getTranscriptPage(sessionId, {}).messages.map((message) => message.role)).toEqual(["user", "assistant"]);
		const file = runtime.getSessionState(sessionId).sessionFile;
		expect(file && (await readFile(file, "utf8"))).toContain('"kind":"cache_warm"');

		await runtime.release(sessionId, { clientId });
	}, 15_000);
});
