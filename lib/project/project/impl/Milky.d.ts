import { Impl } from "#protocol/milky";
import * as Common from "../common.js";
export interface MilkyServerObject {
	url: string | URL;
	access_token?: string;
}
export interface IConfig extends Common.IConfig {
	server: string | URL | MilkyServerObject;
	access_token?: string;
}
export declare class Project extends Common.Project {
	config: IConfig;
	impl: Impl;
	constructor(config: IConfig);
	static createConfig(name: IConfig["name"]): Promise<IConfig>;
	verifyConfig(): void;
	start(): Promise<void> | Promise<import("ws").Event>;
	stop(): Promise<void | import("ws").Event>;
}
