import type { Logger } from "#logger";
import { type inquirerSelect } from "#util/tui.js";
import * as Project from "./project/index.js";
export declare function openInEditor(filePath: string): number;
export default class Tui {
	logger: Logger;
	impl_path: string;
	app_path: string;
	plugin_paths: string[];
	constructor(logger: Logger);
	refreshPlugins(): Promise<Project.DiscoveredPlugin[]>;
	main(): Promise<void>;
	private describeInstance;
	list(): Promise<inquirerSelect<string>>;
	create(preselected?: {
		type: "impl" | "app";
		name: string;
	}): Promise<void>;
	managePlugins(): Promise<void>;
	private selectPluginRootDir;
	installOrCreatePlugin(): Promise<void>;
	pluginMenu(initial: Project.DiscoveredPlugin): Promise<void>;
	configurePluginManifest(plugin: Project.DiscoveredPlugin): Promise<void>;
	editPluginFile(plugin: Project.DiscoveredPlugin): Promise<void>;
	private findDependentInstances;
	deletePlugin(plugin: Project.DiscoveredPlugin): Promise<boolean>;
	exit(): void;
}
