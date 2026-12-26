export interface ParsedWebUiArgs {
	host?: string;
	port?: number;
	token?: string;
	configPath?: string;
	open: boolean;
}
export declare function parseWebUiArgs(args: string[]): ParsedWebUiArgs;
export declare function openBrowser(url: string): void;
