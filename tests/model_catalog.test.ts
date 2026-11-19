import { describe, expect, test } from "bun:test";
import { ModelsError } from "@earendil-works/pi-ai";
import { join } from "node:path";
import { judgeRefresh, refreshModelCatalogs } from "../src/model-catalog.ts";

const staleLogin = (provider: string) => new ModelsError("oauth", `OAuth refresh failed for ${provider}: invalid_grant`);

describe("model catalog refresh", () => {
	test("forces a network refresh into the agent model store", async () => {
		const agentDir = "/tmp/pi-web-model-catalog";
		let createOptions: { authPath: string; modelsPath: string; allowModelNetwork: boolean; refreshOnCreate: boolean; signal: AbortSignal } | undefined;
		let refreshOptions: { allowNetwork: boolean; force: boolean; signal: AbortSignal } | undefined;

		await refreshModelCatalogs({
			agentDir,
			createModelRuntime: async (options) => {
				createOptions = options;
				return {
					refresh: async (refresh) => {
						refreshOptions = refresh;
						return { aborted: false, errors: new Map() };
					},
				};
			},
		});

		expect(createOptions).toMatchObject({
			authPath: join(agentDir, "auth.json"),
			modelsPath: join(agentDir, "models.json"),
			allowModelNetwork: false,
			refreshOnCreate: false,
		});
		expect(refreshOptions).toMatchObject({ allowNetwork: true, force: true });
	});

	test("reports provider refresh failures", async () => {
		const refresh = refreshModelCatalogs({
			createModelRuntime: async () => ({
				refresh: async () => ({
					aborted: false,
					errors: new Map([
						["anthropic", new Error("unavailable")],
						["openai", new Error("unauthorized")],
					]),
				}),
			}),
		});

		await expect(refresh).rejects.toThrow("Could not refresh model catalogs: anthropic: unavailable; openai: unauthorized");
	});

	test("a stale login skips that provider's catalog with a warning, like pi update --models", async () => {
		const refreshed = await refreshModelCatalogs({
			createModelRuntime: async () => ({
				refresh: async () => ({ aborted: false, errors: new Map([["radius", staleLogin("radius")]]) }),
			}),
		});

		expect(refreshed.warnings).toEqual(["skipped model catalog for radius: OAuth refresh failed for radius: invalid_grant (log in again with `pi auth login radius`)"]);
	});

	test("only errors other than a stale login fail the refresh", () => {
		const judged = judgeRefresh(
			new Map<string, Error>([
				["radius", staleLogin("radius")],
				["openrouter", new ModelsError("model_source", "fetch failed")],
				["anthropic", new Error("network down")],
			]),
		);

		expect(judged.warnings).toHaveLength(1);
		expect(judged.failures).toEqual(["openrouter: fetch failed", "anthropic: network down"]);
	});

	test("aborts refreshes after the timeout", async () => {
		const refresh = refreshModelCatalogs({
			timeoutMs: 1,
			createModelRuntime: async () => ({
				refresh: async ({ signal }) => {
					await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
					return { aborted: signal.aborted, errors: new Map() };
				},
			}),
		});

		await expect(refresh).rejects.toThrow("Model catalog refresh timed out.");
	});
});
