import { App } from "#protocol/onebot/v11";
import * as Common from "../common.js";
import * as Philia from "../philia.js";
export interface IConfig extends Common.IConfig {
	server: {
		type: "ws" | "ws-reverse";
		path: string | number;
		access_token?: string;
	};
	access_token?: string;
}
export declare class Project extends Common.Project {
	config: IConfig;
	philia: Philia.Project;
	server?: App.Server;
	client?: App.Client;
	private active?;
	private ready?;
	constructor(config: IConfig);
	static createConfig(name: IConfig["name"]): Promise<IConfig>;
	verifyConfig(): void;
	private handleEvent;
	private connected;
	private closed;
	start(): Promise<unknown>;
	stop(): Promise<void>;
}
