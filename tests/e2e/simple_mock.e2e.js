// The simple-layout mock (mock-ui/simple.html): sign in with Google, a private workspace per person with restart and
// restore, approve-then-undo for a document change, a busy server, a UI that adapts to who signs in and to what the
// backend offers, and chat traffic in pi-web's own event format. Mock backend, no server. Chromium only: the flows are
// the same on a phone, and the canvas tests set the precedent.
import { expect, test } from "@playwright/test";

const MOCK = process.env.MOCK_UI_URL ?? "http://127.0.0.1:4321";

test.beforeEach(({}, testInfo) => {
	test.skip(testInfo.project.name !== "chromium", "mock walkthroughs run once, on laptop chrome");
});

const ALEX = { fullName: "Alex Rivera", email: "alex.rivera@example.com" };

/** @param {import("@playwright/test").Page} page @param {{ signedIn?: boolean, caps?: Record<string, boolean> }} [opts] */
async function openMock(page, { signedIn = true, caps = null } = {}) {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(({ who, off }) => {
		if (sessionStorage.getItem("e2e-ready")) return;
		sessionStorage.setItem("e2e-ready", "1");
		localStorage.clear();
		if (who) localStorage.setItem("pi-simple.me", JSON.stringify(who));
		if (off) localStorage.setItem("pi-simple.mockCaps", JSON.stringify(off));
	}, { who: signedIn ? ALEX : null, off: caps });
	await page.goto(`${MOCK}/simple.html`);
}

/** @param {import("@playwright/test").Page} page @param {string} text */
async function ask(page, text) {
	await page.locator(".composer textarea").fill(text);
	await page.keyboard.press("Enter");
}

test("signing in with Google lands in your own workspace", async ({ page }) => {
	await openMock(page, { signedIn: false });
	await page.getByRole("button", { name: "Sign in with Google" }).click();
	await expect(page.locator(".signin-error")).toContainText("email");
	await page.locator("#signin-name").fill("Alex Rivera");
	await page.locator("#signin-email").fill("alex.rivera@example.com");
	await page.getByRole("button", { name: "Sign in with Google" }).click();
	await expect(page.locator(".signin-step.running")).toBeVisible();
	await expect(page.locator("#signin")).toBeHidden({ timeout: 10_000 });
	await expect(page.locator(".hello h1")).toHaveText(/, Alex$/);
	await expect(page.locator("#ws-status")).toHaveText(/only you can see it/);

	await page.locator("#open-settings").click();
	await page.locator(".set-row", { hasText: "Account" }).getByRole("button", { name: "Sign out" }).click();
	await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
});

test("an approved sheet change can be undone", async ({ page }) => {
	await openMock(page);
	await ask(page, "Update the Q4 client fees sheet with this week's volumes");
	await page.getByRole("button", { name: "Sign in with Google" }).click();
	await page.getByRole("button", { name: "Approve changes" }).click({ timeout: 15_000 });
	await page.getByRole("button", { name: "Undo changes" }).click({ timeout: 15_000 });
	await expect(page.locator(".ac-result", { hasText: "Undone" })).toBeVisible({ timeout: 15_000 });
	await expect(page.locator(".msg.assistant .md").last()).toContainText("back to how it was");
});

test("restarting or restoring the workspace keeps chats and says only you are affected", async ({ page }) => {
	await openMock(page);
	const chats = await page.locator(".sb-chat").count();
	await page.locator("#open-workspace").click();
	await expect(page.locator(".ws-note")).toContainText("Only your workspace is affected");

	await page.locator(".set-row", { hasText: "Restart my workspace" }).getByRole("button", { name: "Restart" }).click();
	await page.locator(".confirm-actions").getByRole("button", { name: "Restart" }).click();
	await expect(page.locator(".banner.warn")).toContainText("Restarting");
	await expect(page.locator("#ws-status")).toHaveText("Restarting…");
	await expect(page.locator(".banner.ok")).toContainText("Everything is where you left it", { timeout: 8_000 });
	await expect(page.locator(".sb-chat")).toHaveCount(chats);

	await page.locator("#open-workspace").click();
	await page.locator(".restore-ctl select").selectOption("yesterday");
	await page.locator(".restore-ctl").getByRole("button", { name: "Restore" }).click();
	await page.locator(".confirm-actions").getByRole("button", { name: "Restore files" }).click();
	await expect(page.locator(".banner.ok")).toContainText("back to yesterday", { timeout: 8_000 });
});

test("on a busy server the next message waits in line, then gets its answer", async ({ page }) => {
	await openMock(page);
	await page.locator("#open-settings").click();
	await page.locator(".set-row", { hasText: "Busy server" }).getByRole("button", { name: "Try it" }).click();
	await ask(page, "What does Acme Capital hold right now?");
	await expect(page.locator(".queue-note")).toContainText("You're next in line");
	await expect(page.locator(".queue-note")).toHaveCount(0, { timeout: 8_000 });
	await expect(page.locator(".msg.assistant").last().locator(".msg-actions")).toBeVisible({ timeout: 30_000 });
	await expect(page.locator(".msg.assistant").last()).toContainText("risk system");
});

test("everything about the person comes from who signs in, with placeholders for the rest", async ({ page }) => {
	await openMock(page, { signedIn: false });
	await expect(page.locator(".signin-title")).toHaveText("Sign in to pi");
	await page.locator("#signin-email").fill("sam.lee@acme-capital.co.uk");
	await page.getByRole("button", { name: "Sign in with Google" }).click();
	await expect(page.locator("#signin")).toBeHidden({ timeout: 10_000 });
	await expect(page.locator(".hello h1")).toHaveText(/, Sam$/);
	await expect(page.locator("#me-name")).toHaveText("Sam Lee");
	await expect(page.locator("#me-avatar")).toHaveText("SL");
	await expect(page.locator("#brand-name")).toHaveText("Acme Capital");
	await expect(page.locator("#me-sub")).toHaveText("Acme Capital workspace");
	await page.locator("#open-settings").click();
	await expect(page.locator(".set-row", { hasText: "Account" })).toContainText("sam.lee@acme-capital.co.uk");
	await page.locator(".set-row", { hasText: "Account" }).getByRole("button", { name: "Sign out" }).click();
	await page.locator("#signin-email").fill("pat@gmail.com");
	await page.getByRole("button", { name: "Sign in with Google" }).click();
	await expect(page.locator("#signin")).toBeHidden({ timeout: 10_000 });
	await expect(page.locator("#brand-name")).toHaveText("pi");
	await expect(page.locator("#me-sub")).toHaveText("Your workspace");
	await expect(page.locator(".hello h1")).toHaveText(/, Pat$/);
});

test("features the backend doesn't offer are hidden, not faked", async ({ page }) => {
	await openMock(page, { caps: { team: false, workspace: false, connections: false, agents: false, verify: false, routines: false } });
	await expect(page.locator(".hello h1")).toHaveText(/, Alex$/);
	await expect(page.locator(".lobby-sec", { hasText: "Around now" })).toHaveCount(0);
	await expect(page.locator(".lobby-sec", { hasText: "Today's routines" })).toHaveCount(0);
	await expect(page.locator('[data-nav="agents"]')).toBeHidden();
	await expect(page.locator('[data-nav="connections"]')).toBeHidden();
	await expect(page.locator("#open-workspace")).toBeHidden();
	await expect(page.locator(".card.qs")).toHaveCount(0);
	await ask(page, "What does Acme Capital hold right now?");
	const answer = page.locator(".msg.assistant").last();
	await expect(answer.locator(".msg-actions")).toBeVisible({ timeout: 30_000 });
	await expect(answer.getByRole("button", { name: "Send" })).toBeVisible();
	await expect(answer.getByRole("button", { name: "Double-check" })).toHaveCount(0);
	await expect(answer.getByRole("button", { name: "Ask a person" })).toHaveCount(0);
	await expect(page.locator("#share-btn")).toBeHidden();
	await expect(page.locator(".ptab", { hasText: "Team" })).toHaveCount(0);
});

test("chat traffic is pi-web's own event format", async ({ page }) => {
	await openMock(page);
	await ask(page, "Update the Q4 client fees sheet with this week's volumes");
	await page.getByRole("button", { name: "Sign in with Google" }).click();
	await page.getByRole("button", { name: "Approve changes" }).click({ timeout: 15_000 });
	await expect(page.locator(".msg.assistant").last().locator(".msg-actions")).toBeVisible({ timeout: 30_000 });
	const seen = await page.evaluate(async () => {
		const { backend, state } = window.__simpleMock;
		const events = await backend.sessions.history(state.currentId);
		return events.map((e) => (e.type === "agent_event" ? `agent_event:${e.event.type}` : e.type));
	});
	for (const type of ["agent_event:agent_start", "agent_event:tool_execution_start", "agent_event:tool_execution_end", "agent_event:message_update", "agent_event:agent_end", "state_patch", "extension_ui_request", "extension_ui_closed"])
		expect(seen).toContain(type);
});
