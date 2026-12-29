import { Type } from "typebox";
import { Impl } from "#protocol/onebot/v11";
import * as Common from "../common.js";
export interface IConfig extends Common.IConfig {
	server: {
		type: "ws" | "ws-reverse";
		path: string | number;
		access_token?: string;
	};
	access_token?: string;
}
export declare function parseOneBotWsBind(raw: string | number): {
	host?: string;
	port: number;
};
export declare const parseOneBotWsReverseBind: typeof parseOneBotWsBind;
export declare class Project extends Common.Project {
	config: IConfig;
	server?: Impl.Server;
	client?: Impl.Client;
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
			opts: Type.TOptional<Type.TRecord<"^[\\s\\S]*$", Type.TAny>>;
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
	start(): Promise<unknown>;
	stop(): Promise<void>;
}
