export type PluginRole = "app" | "impl";
export interface PluginEntry {
	name: string;
	dir: string;
	version?: string;
	description?: string;
	role?: string;
	hasManifest: boolean;
	hasPackageJson: boolean;
}
export interface ParsedPluginArgs {
	subcommand: string;
	name?: string;
	role: PluginRole;
	pluginsDir: string;
	json: boolean;
}
export declare function validatePluginName(name: string): string;
export declare function resolvePluginPath(pluginsDir: string, name: string): string;
export declare function parsePluginArgs(argv: string[]): ParsedPluginArgs;
export declare function listPlugins(pluginsDir: string): Promise<PluginEntry[]>;
export declare function scaffoldPlugin(pluginsDir: string, name: string, role?: PluginRole): Promise<string>;
export declare function removePlugin(pluginsDir: string, name: string): Promise<string>;
export declare function runPluginCli(argv: string[]): Promise<void>;
