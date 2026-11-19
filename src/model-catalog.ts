import { getAgentDir, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";

interface ModelCatalogRefreshResult {
	aborted: boolean;
	errors: ReadonlyMap<string, Error>;
}

interface ModelCatalogRuntime {
	refresh(options: { allowNetwork: boolean; force: boolean; signal: AbortSignal }): Promise<ModelCatalogRefreshResult>;
}

interface ModelRuntimeCreateOptions {
	authPath: string;
	modelsPath: string;
	allowModelNetwork: boolean;
	refreshOnCreate: boolean;
	signal: AbortSignal;
}

interface RefreshModelCatalogOptions {
	agentDir?: string;
	timeoutMs?: number;
	createModelRuntime?: (options: ModelRuntimeCreateOptions) => Promise<ModelCatalogRuntime>;
}

/** Providers whose catalog was skipped, each with a line to show; the other catalogs refreshed. */
export interface ModelCatalogRefresh {
	warnings: string[];
}

/** pi-ai's ModelsError with code "oauth": a login's token refresh failed, so only that provider's catalog is out of reach. */
function isStaleLogin(error: Error): boolean {
	return "code" in error && error.code === "oauth";
}

/**
 * pi's own rule for `pi update --models` (1.5.1): a stale login skips that provider's catalog with a warning; any other
 * provider error fails the refresh.
 */
export function judgeRefresh(errors: ReadonlyMap<string, Error>): { warnings: string[]; failures: string[] } {
	const entries = [...errors];
	return {
		warnings: entries
			.filter(([, error]) => isStaleLogin(error))
			.map(([provider, error]) => `skipped model catalog for ${provider}: ${error.message} (log in again with \`pi auth login ${provider}\`)`),
		failures: entries.filter(([, error]) => !isStaleLogin(error)).map(([provider, error]) => `${provider}: ${error.message}`),
	};
}

export async function refreshModelCatalogs(options: RefreshModelCatalogOptions = {}): Promise<ModelCatalogRefresh> {
	const agentDir = options.agentDir ?? getAgentDir();
	const createModelRuntime = options.createModelRuntime ?? ModelRuntime.create;
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);

	try {
		const modelRuntime = await createModelRuntime({
			authPath: join(agentDir, "auth.json"),
			modelsPath: join(agentDir, "models.json"),
			allowModelNetwork: false,
			refreshOnCreate: false,
			signal: controller.signal,
		});
		const result = await modelRuntime.refresh({
			allowNetwork: true,
			force: true,
			signal: controller.signal,
		});
		if (result.aborted || controller.signal.aborted) throw new Error("Model catalog refresh timed out.");
		const { warnings, failures } = judgeRefresh(result.errors);
		if (failures.length > 0) throw new Error(`Could not refresh model catalogs: ${failures.join("; ")}`);
		return { warnings };
	} finally {
		clearTimeout(timeout);
	}
}
