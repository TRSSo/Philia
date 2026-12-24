import type * as Common from "./common.js";
import { type DiscoveredPlugin } from "./rust.js";
export * from "./rust.js";
export type type = {
	[key: string]: () => Promise<{
		Project: (new (...args: ConstructorParameters<typeof Common.Project>) => Common.Project) & typeof Common.Project;
	}>;
};
export declare const impl: type;
export declare const app: type;
export declare const plugins: Map<string, DiscoveredPlugin>;
export declare function getPluginInfo(name: string): DiscoveredPlugin | undefined;
export declare function resolveProjectKey(cfg?: {
	name?: string;
	plugin?: string;
}): string | undefined;
/** 重新扫描 plugin/ 与 plugins/ 目录并刷新 impl / app 注册表 */
export declare function refreshPlugins(pluginDirs?: string[]): Promise<DiscoveredPlugin[]>;
