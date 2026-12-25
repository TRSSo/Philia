import { type PhiliaOptionItem } from "./index.js";
export type DynamicSourceProvider = (sourceName: string) => Promise<PhiliaOptionItem[]>;
export interface TuiSchemaContext {
	resolveSource?: DynamicSourceProvider;
	initialValues?: Record<string, any>;
}
/**
 * 基于声明式 JSON Schema + `x-philia` 运行交互式 TUI 创建向导。
 */
export declare function renderCreateWizard<T extends Record<string, any>>(rootSchema: unknown, ctx?: TuiSchemaContext): Promise<T>;
/**
 * 基于声明式 JSON Schema + `x-philia` 渲染 TUI `⚙️ 设置` 交互编辑菜单，支持逐项修改、联动锁定与校验。
 * 返回修改后的新配置对象；若用户选择放弃更改则返回 `undefined`。
 */
export declare function renderSettingsMenu<T extends Record<string, any>>(rootSchema: unknown, existingConfig: T, ctx?: TuiSchemaContext): Promise<T | undefined>;
