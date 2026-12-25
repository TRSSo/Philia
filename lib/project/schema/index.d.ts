import { type Static, type TSchema, Type } from "typebox";
import Format from "typebox/format";
import Value from "typebox/value";
export { Format, type Static, type TSchema, Type, Value };
export declare const SECRET_MASK = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
export declare function ensurePhiliaFormats(): void;
export type PhiliaWidgetKind = "text" | "password" | "number" | "port" | "select" | "multiselect" | "checkbox" | "tags" | "url" | "hidden" | "object";
export interface PhiliaOptionItem {
	label: string;
	value: string | number | boolean;
	description?: string;
}
export interface PhiliaFieldCondition {
	/** JSON Pointer (`/server/type`) or relative pointer (`./type`) */
	path: string;
	equals?: unknown;
	notEquals?: unknown;
	in?: unknown[];
}
export interface PhiliaFieldLock {
	when?: PhiliaFieldCondition | PhiliaFieldCondition[];
	targetPath: string;
	value: unknown;
	reason?: string;
}
export interface PhiliaFieldVariant {
	when: PhiliaFieldCondition | PhiliaFieldCondition[];
	schema: PhiliaJsonSchema;
}
export interface PhiliaSchemaExt {
	title?: string;
	prompt?: string;
	description?: string;
	placeholder?: string;
	widget?: PhiliaWidgetKind;
	options?: PhiliaOptionItem[];
	source?: "socket-servers-impl" | "socket-servers-app" | "impl-projects" | "app-projects" | (string & {});
	allowCustom?: boolean;
	customPrompt?: string;
	customSeparator?: string;
	customTransform?: "socket-uri" | "trim";
	secret?: boolean;
	omitIfEmpty?: boolean;
	readonly?: boolean;
	skipInWizard?: boolean;
	autoGenerate?: "ulid";
	group?: string;
	order?: number;
	when?: PhiliaFieldCondition | PhiliaFieldCondition[];
	locks?: PhiliaFieldLock[];
	variants?: PhiliaFieldVariant[];
}
export interface PhiliaJsonSchema {
	$schema?: string;
	type?: string | string[];
	title?: string;
	description?: string;
	default?: unknown;
	const?: unknown;
	enum?: unknown[];
	format?: string;
	pattern?: string;
	minLength?: number;
	maxLength?: number;
	minimum?: number;
	maximum?: number;
	minItems?: number;
	maxItems?: number;
	items?: PhiliaJsonSchema;
	properties?: Record<string, PhiliaJsonSchema>;
	required?: string[];
	additionalProperties?: boolean | PhiliaJsonSchema;
	anyOf?: PhiliaJsonSchema[];
	oneOf?: PhiliaJsonSchema[];
	allOf?: PhiliaJsonSchema[];
	"x-philia"?: PhiliaSchemaExt;
	[key: string]: unknown;
}
export type InferConfig<S extends TSchema> = Static<S>;
/** 为 TypeBox Schema 附加 `x-philia` 元数据并保留完整静态类型推导 */
export declare function withPhilia<S extends TSchema>(schema: S, ext: PhiliaSchemaExt): S;
/** 定义统一项目配置 Schema（一次声明，同时用于 TS 类型、运行时校验、TUI 向导/设置与 WebUI 动态表单） */
export declare function defineConfigSchema<S extends TSchema>(schema: S, ext?: PhiliaSchemaExt): S;
/** 序列化为纯 JSON Schema Draft 2020-12 对象（可直接跨进程/HTTP 传输或与 Rust schemars 对齐） */
export declare function toPlainJsonSchema(schema: unknown): PhiliaJsonSchema;
export declare function splitPointer(pointer: string): string[];
export declare function joinPointer(segments: string[]): string;
export declare function resolvePointerSegments(pathExpr: string, currentParentSegments: string[]): string[];
export declare function getBySegments(root: unknown, segments: string[]): unknown;
export declare function setBySegments(root: Record<string, any>, segments: string[], value: unknown): void;
export declare function deleteBySegments(root: Record<string, any>, segments: string[]): void;
export declare function evaluateCondition(cond: PhiliaFieldCondition | PhiliaFieldCondition[] | undefined, rootData: unknown, parentSegments?: string[]): boolean;
/** 根据当前表单值解析带 `variants` 的字段有效子 Schema；若无匹配变体且定义了 variants 则返回 undefined */
export declare function resolveEffectiveFieldSchema(fieldSchema: PhiliaJsonSchema, rootData: unknown, parentSegments?: string[]): PhiliaJsonSchema | undefined;
export interface ActiveFieldLock {
	value: unknown;
	reason?: string;
}
export declare function collectActiveLocks(rootSchema: PhiliaJsonSchema, rootData: unknown): Map<string, ActiveFieldLock>;
export declare function formatSocketCustomItem(raw: string): string;
export declare function normalizeConfigWithSchema<T extends Record<string, any>>(rootSchema: unknown, rawData: T, opts?: {
	isCreate?: boolean;
	applyDefaults?: boolean;
}): T;
export interface SchemaValidationIssue {
	path: string;
	message: string;
}
export declare function validateConfigSchema(rootSchema: unknown, data: unknown): {
	valid: boolean;
	errors: SchemaValidationIssue[];
};
/** 将配置对象中所有标记 `secret: true` 的非空字段脱敏为 `••••••••` */
export declare function redactConfigSecrets<T>(rootSchema: unknown, config: T): T;
/** 在保存配置前，若新配置中的敏感字段仍为掩码哨兵 `••••••••`，自动还原磁盘中已有的真实密钥 */
export declare function restoreRedactedSecrets<T>(rootSchema: unknown, incoming: T, existingOnDisk: Record<string, any> | undefined): T;
/**
 * 使用 `eemeli/yaml` Document AST 原地合并配置变更，最大程度保留用户在 `config.yml` 中手写的注释与空行。
 */
export declare function updateYamlPreservingComments(rawYaml: string, nextConfig: Record<string, unknown>): string;
/** 同目录临时文件 + `fsync` + `rename` 原子写回 `config.yml`（兼容 Docker 单文件挂载 `EBUSY` 回退） */
export declare function writeConfigYamlAtomic(filePath: string, nextConfig: Record<string, unknown>, existingRawYaml?: string): Promise<string>;
export declare const LOGGER_LEVEL_OPTIONS: PhiliaOptionItem[];
export declare function createLoggerConfigSchema(): Type.TOptional<Type.TObject<{
	level: Type.TOptional<Type.TUnion<[Type.TLiteral<"ALL">, Type.TLiteral<"TRACE">, Type.TLiteral<"DEBUG">, Type.TLiteral<"INFO">, Type.TLiteral<"WARN">, Type.TLiteral<"ERROR">, Type.TLiteral<"FATAL">, Type.TLiteral<"MARK">, Type.TLiteral<"OFF">]>>;
}>>;
export declare function createCommandConfigSchema(): Type.TObject<{
	prefix: Type.TString;
	split: Type.TString;
}>;
export declare function createPhiliaRpcSchema(connectType: "Impl" | "App", lockedRole?: "Server" | "Client"): Type.TObject<{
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
