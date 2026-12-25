import { App } from "#protocol/onebot/v11";
import { Type } from "../../schema/index.js";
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
	static getConfigSchema(name?: string): Type.TObject<{
		id: Type.TString;
		name: Type.TString;
		server: Type.TObject<{
			type: Type.TUnion<[Type.TLiteral<"ws">, Type.TLiteral<"ws-reverse">]>;
			path: Type.TUnion<[Type.TString, Type.TInteger]>;
			access_token: Type.TOptional<Type.TString>;
		}>;
		philia: Type.TObject<{
			name: Type.TString;
			type: Type.TUnion<[Type.TLiteral<"Socket">, Type.TLiteral<"WebSocket">]>;
			role: Type.TUnion<[Type.TLiteral<"Server">, Type.TLiteral<"Client">]>;
			path: Type.TOptional<Type.TUnion<[Type.TString, Type.TInteger, Type.TArray<Type.TString>]>>;
			http: Type.TOptional<Type.TObject<{
				port: Type.TInteger;
				path: Type.TOptional<Type.TString>;
				access_token: Type.TOptional<Type.TString>;
			}>>;
			opts: Type.TOptional<Type.TRecord<"^.*$", Type.TAny>>;
			logger: Type.TOptional<Type.TObject<{
				level: Type.TOptional<Type.TUnion<[Type.TLiteral<"ALL">, Type.TLiteral<"TRACE">, Type.TLiteral<"DEBUG">, Type.TLiteral<"INFO">, Type.TLiteral<"WARN">, Type.TLiteral<"ERROR">, Type.TLiteral<"FATAL">, Type.TLiteral<"MARK">, Type.TLiteral<"OFF">]>>;
			}>>;
		}>;
		logger: Type.TOptional<Type.TObject<{
			level: Type.TOptional<Type.TUnion<[Type.TLiteral<"ALL">, Type.TLiteral<"TRACE">, Type.TLiteral<"DEBUG">, Type.TLiteral<"INFO">, Type.TLiteral<"WARN">, Type.TLiteral<"ERROR">, Type.TLiteral<"FATAL">, Type.TLiteral<"MARK">, Type.TLiteral<"OFF">]>>;
		}>>;
	}>;
	static createConfig(name: IConfig["name"]): Promise<IConfig>;
	verifyConfig(): void;
	private handleEvent;
	private connected;
	private closed;
	start(): Promise<unknown>;
	stop(): Promise<void>;
}
