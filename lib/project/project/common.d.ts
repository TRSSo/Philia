import { type Logger } from "#logger";
import { Manager, type type as ManagerType } from "../manager/index.js";
import { type TSchema } from "../schema/index.js";
import * as Philia from "./philia.js";
export interface IConfig {
	/** 项目ID */
	id: string;
	/** 项目名 */
	name: string;
	/** 项目 Philia 端配置 */
	philia: Philia.IConfig;
	/** 日志配置 */
	logger?: ManagerType.LoggerConfig;
	/** 项目管理器配置 */
	manager?: ManagerType.ManagerConfig;
}
export interface IServiceConfig extends Omit<IConfig, "philia"> {
	philia?: Philia.IConfig;
}
export declare abstract class Project {
	config: IConfig;
	static configSchema?: TSchema;
	static requiresPhilia: boolean;
	logger: Logger;
	manager: Manager;
	constructor(config: IConfig);
	verifyPhiliaConfig(): void;
	/** 获取声明式项目配置 Schema（子类可重写或直接设置 static configSchema，一次编写供 TUI 与 WebUI 共用） */
	static getConfigSchema(name?: string, connectType?: "Impl" | "App"): TSchema;
	/** 创建配置文件，静态方法（自动由 getConfigSchema 驱动） */
	static createConfig(name: IConfig["name"]): Promise<IConfig>;
	/** 验证配置 */
	abstract verifyConfig(): void;
	/** 启动项目 */
	abstract start(): Promise<unknown>;
	/** 停止项目 */
	abstract stop(): Promise<unknown>;
}
