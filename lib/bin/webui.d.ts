export interface ParsedWebUiArgs {
	host?: string;
	port?: number;
	token?: string;
	configPath?: string;
	open: boolean;
}
export interface BrowserCommand {
	cmd: string;
	args: string[];
}
export declare function parseWebUiArgs(args: string[]): ParsedWebUiArgs;
export declare function normalizeBrowserUrl(rawUrl: string): string | null;
export declare function resolveBrowserCommand(url: string, platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv): BrowserCommand | null;
export declare function openBrowser(url: string): boolean;
