// The simple-layout mock (mock-ui/simple.html): sign in with Google, a private workspace per person with restart and
// restore, approve-then-undo for a document change, and a busy server. Scripted answers, no backend. Chromium only:
// the flows are the same on a phone, and the canvas tests set the precedent.
import { expect, test } from "@playwright/test";

const MOCK = process.env.MOCK_UI_URL ?? "http://127.0.0.1:4321";

test.beforeEach(({}, testInfo) => {
	test.skip(testInfo.project.name !== "chromium", "mock walkthroughs run once, on laptop chrome");
});

/** @param {import("@playwright/test").Page} page @param {{ signedIn?: boolean }} [opts] */
async function openMock(page, { signedIn = true } = {}) {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript((on) => {
		localStorage.clear();
		if (on) localStorage.setItem("pi-simple.signedIn", "1");
	}, signedIn);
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
