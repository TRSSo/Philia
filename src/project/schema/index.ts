import fss from "node:fs"
import fs from "node:fs/promises"
import Path from "node:path"
import { type Static, type TSchema, Type } from "typebox"
import Format from "typebox/format"
import Value from "typebox/value"
import { ulid } from "ulid"
import YAML from "yaml"
import { isWindowsPipePath } from "#connect/socket/address.js"

export { Format, type Static, type TSchema, Type, Value }

export const SECRET_MASK = "••••••••"

let formatsRegistered = false
export function ensurePhiliaFormats() {
  if (formatsRegistered) return
  formatsRegistered = true
  const isUrl = (v: string) => {
    if (typeof v !== "string" || !v.trim()) return false
    try {
      new URL(v)
      return true
    } catch {
      return false
    }
  }
  Format.Set("url", isUrl)
  Format.Set("uri", isUrl)
  Format.Set("http-url", (v: string) => {
    if (!isUrl(v)) return false
    const p = new URL(v).protocol
    return p === "http:" || p === "https:"
  })
  Format.Set("ws-url", (v: string) => {
    if (!isUrl(v)) return false
    const p = new URL(v).protocol
    return p === "ws:" || p === "wss:"
  })
  Format.Set("ulid", (v: string) => typeof v === "string" && v.trim().length > 0)
}
ensurePhiliaFormats()

export type PhiliaWidgetKind =
  | "text"
  | "password"
  | "number"
  | "port"
  | "select"
  | "multiselect"
  | "checkbox"
  | "tags"
  | "url"
  | "hidden"
  | "object"

export interface PhiliaOptionItem {
  label: string
  value: string | number | boolean
  description?: string
}

export interface PhiliaFieldCondition {
  /** JSON Pointer (`/server/type`) or relative pointer (`./type`) */
  path: string
  equals?: unknown
  notEquals?: unknown
  in?: unknown[]
}

export interface PhiliaFieldLock {
  when?: PhiliaFieldCondition | PhiliaFieldCondition[]
  targetPath: string
  value: unknown
  reason?: string
}

export interface PhiliaFieldVariant {
  when: PhiliaFieldCondition | PhiliaFieldCondition[]
  schema: PhiliaJsonSchema
}

export interface PhiliaSchemaExt {
  title?: string
  prompt?: string
  description?: string
  placeholder?: string
  widget?: PhiliaWidgetKind
  options?: PhiliaOptionItem[]
  source?:
    | "socket-servers-impl"
    | "socket-servers-app"
    | "impl-projects"
    | "app-projects"
    | (string & {})
  allowCustom?: boolean
  customPrompt?: string
  customSeparator?: string
  customTransform?: "socket-uri" | "trim"
  secret?: boolean
  omitIfEmpty?: boolean
  readonly?: boolean
  skipInWizard?: boolean
  autoGenerate?: "ulid"
  group?: string
  order?: number
  when?: PhiliaFieldCondition | PhiliaFieldCondition[]
  locks?: PhiliaFieldLock[]
  variants?: PhiliaFieldVariant[]
}

export interface PhiliaJsonSchema {
  $schema?: string
  type?: string | string[]
  title?: string
  description?: string
  default?: unknown
  const?: unknown
  enum?: unknown[]
  format?: string
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  items?: PhiliaJsonSchema
  properties?: Record<string, PhiliaJsonSchema>
  required?: string[]
  additionalProperties?: boolean | PhiliaJsonSchema
  anyOf?: PhiliaJsonSchema[]
  oneOf?: PhiliaJsonSchema[]
  allOf?: PhiliaJsonSchema[]
  "x-philia"?: PhiliaSchemaExt
  [key: string]: unknown
}

export type InferConfig<S extends TSchema> = Static<S>

/** 为 TypeBox Schema 附加 `x-philia` 元数据并保留完整静态类型推导 */
export function withPhilia<S extends TSchema>(schema: S, ext: PhiliaSchemaExt): S {
  const prev = (schema as unknown as PhiliaJsonSchema)["x-philia"]
  return Object.assign(schema, {
    ...(ext.title && !(schema as unknown as PhiliaJsonSchema).title ? { title: ext.title } : {}),
    ...(ext.description && !(schema as unknown as PhiliaJsonSchema).description
      ? { description: ext.description }
      : {}),
    "x-philia": prev ? { ...prev, ...ext } : ext,
  })
}

/** 定义统一项目配置 Schema（一次声明，同时用于 TS 类型、运行时校验、TUI 向导/设置与 WebUI 动态表单） */
export function defineConfigSchema<S extends TSchema>(schema: S, ext?: PhiliaSchemaExt): S {
  return ext ? withPhilia(schema, ext) : schema
}

/** 序列化为纯 JSON Schema Draft 2020-12 对象（可直接跨进程/HTTP 传输或与 Rust schemars 对齐） */
export function toPlainJsonSchema(schema: unknown): PhiliaJsonSchema {
  const plain = JSON.parse(JSON.stringify(schema)) as PhiliaJsonSchema
  plain.$schema ??= "https://json-schema.org/draft/2020-12/schema"
  return plain
}

export function splitPointer(pointer: string): string[] {
  const trimmed = pointer.trim()
  if (!trimmed || trimmed === "/") return []
  const normalized = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed.replace(/^\.\//, "")
  return normalized
    .split("/")
    .filter(Boolean)
    .map(seg => seg.replace(/~1/g, "/").replace(/~0/g, "~"))
}

export function joinPointer(segments: string[]): string {
  if (!segments.length) return "/"
  return `/${segments.map(s => s.replace(/~/g, "~0").replace(/\//g, "~1")).join("/")}`
}

export function resolvePointerSegments(
  pathExpr: string,
  currentParentSegments: string[],
): string[] {
  const trimmed = pathExpr.trim()
  if (trimmed.startsWith("./")) {
    return [...currentParentSegments, ...splitPointer(trimmed.slice(2))]
  }
  if (trimmed.startsWith("../")) {
    const base = currentParentSegments.slice(0, -1)
    return [...base, ...splitPointer(trimmed.slice(3))]
  }
  return splitPointer(trimmed)
}

export function getBySegments(root: unknown, segments: string[]): unknown {
  let cur: any = root
  for (const seg of segments) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined
    cur = cur[seg]
  }
  return cur
}

export function setBySegments(root: Record<string, any>, segments: string[], value: unknown): void {
  if (!segments.length) return
  let cur: Record<string, any> = root
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    if (cur[key] === null || typeof cur[key] !== "object" || Array.isArray(cur[key])) {
      cur[key] = {}
    }
    cur = cur[key]
  }
  cur[segments[segments.length - 1]] = value
}

export function deleteBySegments(root: Record<string, any>, segments: string[]): void {
  if (!segments.length) return
  let cur: any = root
  for (let i = 0; i < segments.length - 1; i++) {
    cur = cur?.[segments[i]]
    if (!cur || typeof cur !== "object") return
  }
  delete cur[segments[segments.length - 1]]
}

export function evaluateCondition(
  cond: PhiliaFieldCondition | PhiliaFieldCondition[] | undefined,
  rootData: unknown,
  parentSegments: string[] = [],
): boolean {
  if (!cond) return true
  const list = Array.isArray(cond) ? cond : [cond]
  return list.every(item => {
    const target = getBySegments(rootData, resolvePointerSegments(item.path, parentSegments))
    if (item.equals !== undefined && target !== item.equals) return false
    if (item.notEquals !== undefined && target === item.notEquals) return false
    if (Array.isArray(item.in) && !item.in.includes(target)) return false
    return true
  })
}

/** 根据当前表单值解析带 `variants` 的字段有效子 Schema；若无匹配变体且定义了 variants 则返回 undefined */
export function resolveEffectiveFieldSchema(
  fieldSchema: PhiliaJsonSchema,
  rootData: unknown,
  parentSegments: string[] = [],
): PhiliaJsonSchema | undefined {
  const ext = fieldSchema["x-philia"]
  if (!evaluateCondition(ext?.when, rootData, parentSegments)) return undefined
  if (!ext?.variants?.length) return fieldSchema

  for (const variant of ext.variants) {
    if (evaluateCondition(variant.when, rootData, parentSegments)) {
      const childExt = variant.schema["x-philia"]
      return {
        ...variant.schema,
        title: variant.schema.title ?? fieldSchema.title,
        description: variant.schema.description ?? fieldSchema.description,
        "x-philia": {
          ...ext,
          variants: undefined,
          ...childExt,
        },
      }
    }
  }
  return undefined
}

export interface ActiveFieldLock {
  value: unknown
  reason?: string
}

export function collectActiveLocks(
  rootSchema: PhiliaJsonSchema,
  rootData: unknown,
): Map<string, ActiveFieldLock> {
  const locks = new Map<string, ActiveFieldLock>()
  const walk = (node: PhiliaJsonSchema, segs: string[]) => {
    const ext = node["x-philia"]
    if (!evaluateCondition(ext?.when, rootData, segs.slice(0, -1))) return
    if (ext?.locks) {
      for (const lk of ext.locks) {
        if (evaluateCondition(lk.when, rootData, segs)) {
          const targetSegs = resolvePointerSegments(lk.targetPath, segs)
          locks.set(joinPointer(targetSegs), { value: lk.value, reason: lk.reason })
        }
      }
    }
    if (node.properties && typeof node.properties === "object") {
      for (const [k, child] of Object.entries(node.properties)) {
        const effective = resolveEffectiveFieldSchema(child, rootData, segs)
        if (effective) walk(effective, [...segs, k])
      }
    }
  }
  walk(toPlainJsonSchema(rootSchema), [])
  return locks
}

export function formatSocketCustomItem(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  if (
    trimmed.startsWith("tcp://") ||
    trimmed.startsWith("unix://") ||
    trimmed.startsWith("file://") ||
    isWindowsPipePath(trimmed)
  )
    return trimmed
  return `file://${trimmed}`
}

export function normalizeConfigWithSchema<T extends Record<string, any>>(
  rootSchema: unknown,
  rawData: T,
  opts: { isCreate?: boolean; applyDefaults?: boolean } = {},
): T {
  const plain = toPlainJsonSchema(rootSchema)
  const draft: Record<string, any> = structuredClone(rawData ?? {})

  const applyPass = () => {
    const locks = collectActiveLocks(plain, draft)
    for (const [ptr, lk] of locks) {
      setBySegments(draft, splitPointer(ptr), structuredClone(lk.value))
    }

    const walk = (node: PhiliaJsonSchema, segs: string[], requiredInParent: boolean) => {
      const parentSegs = segs.slice(0, -1)
      const effective = segs.length ? resolveEffectiveFieldSchema(node, draft, parentSegs) : node
      if (!effective) {
        if (segs.length) deleteBySegments(draft, segs)
        return
      }
      const ext = effective["x-philia"]
      const cur = segs.length ? getBySegments(draft, segs) : draft

      if (opts.isCreate && ext?.autoGenerate === "ulid" && (cur === undefined || cur === "")) {
        setBySegments(draft, segs, ulid())
        return
      }

      if (
        (opts.applyDefaults ?? opts.isCreate) &&
        cur === undefined &&
        effective.default !== undefined
      ) {
        setBySegments(draft, segs, structuredClone(effective.default))
      }

      const afterDefault = segs.length ? getBySegments(draft, segs) : draft
      if (
        ext?.omitIfEmpty &&
        !requiredInParent &&
        (afterDefault === "" ||
          afterDefault === undefined ||
          afterDefault === null ||
          (Array.isArray(afterDefault) && afterDefault.length === 0))
      ) {
        deleteBySegments(draft, segs)
        return
      }

      if (effective.properties && typeof effective.properties === "object") {
        if (afterDefault === undefined && !requiredInParent && !opts.isCreate) return
        const reqSet = new Set(effective.required ?? [])
        const entries = Object.entries(effective.properties).sort(
          (a, b) => (a[1]["x-philia"]?.order ?? 100) - (b[1]["x-philia"]?.order ?? 100),
        )
        for (const [k, child] of entries) {
          walk(child, [...segs, k], reqSet.has(k))
        }
      }
    }
    walk(plain, [], true)
  }

  applyPass()
  applyPass()
  return draft as T
}

export interface SchemaValidationIssue {
  path: string
  message: string
}

export function validateConfigSchema(
  rootSchema: unknown,
  data: unknown,
): { valid: boolean; errors: SchemaValidationIssue[] } {
  ensurePhiliaFormats()
  const plain = toPlainJsonSchema(rootSchema)
  const errors: SchemaValidationIssue[] = []

  if (!Value.Check(plain as unknown as TSchema, data)) {
    for (const err of Value.Errors(plain as unknown as TSchema, data)) {
      errors.push({
        path: err.instancePath || "/",
        message: err.message,
      })
    }
  }

  // Also check active conditional variants for sharper field-level diagnostics
  const checkVariants = (node: PhiliaJsonSchema, segs: string[]) => {
    if (!node.properties) return
    const reqSet = new Set(node.required ?? [])
    for (const [key, prop] of Object.entries(node.properties)) {
      const nextSegs = [...segs, key]
      const eff = resolveEffectiveFieldSchema(prop, data, segs)
      if (!eff) continue
      const val = getBySegments(data, nextSegs)
      if (val === undefined) {
        if (reqSet.has(key) && !eff["x-philia"]?.omitIfEmpty) {
          const ptr = joinPointer(nextSegs)
          if (!errors.some(e => e.path === ptr)) {
            errors.push({ path: ptr, message: `缺少必填配置项 ${eff.title ?? key}` })
          }
        }
        continue
      }
      if (prop["x-philia"]?.variants?.length) {
        const branchClean = toPlainJsonSchema(eff)
        if (!Value.Check(branchClean as unknown as TSchema, val)) {
          const ptr = joinPointer(nextSegs)
          errors.push({
            path: ptr,
            message: `${eff.title ?? key} 格式或取值不符合当前模式要求`,
          })
        }
      }
      if (eff.properties) checkVariants(eff, nextSegs)
    }
  }
  checkVariants(plain, [])

  const deduped = new Map<string, SchemaValidationIssue>()
  for (const item of errors) {
    const key = `${item.path}::${item.message}`
    if (!deduped.has(key)) deduped.set(key, item)
  }
  return { valid: deduped.size === 0, errors: [...deduped.values()] }
}

function isSecretNode(node: PhiliaJsonSchema): boolean {
  const ext = node["x-philia"]
  return Boolean(ext?.secret || ext?.widget === "password" || node.format === "password")
}

/** 将配置对象中所有标记 `secret: true` 的非空字段脱敏为 `••••••••` */
export function redactConfigSecrets<T>(rootSchema: unknown, config: T): T {
  if (!config || typeof config !== "object") return config
  const plain = toPlainJsonSchema(rootSchema)
  const out = structuredClone(config) as Record<string, any>

  const walk = (node: PhiliaJsonSchema, segs: string[]) => {
    const eff = segs.length ? resolveEffectiveFieldSchema(node, out, segs.slice(0, -1)) : node
    const target = eff ?? node
    const val = segs.length ? getBySegments(out, segs) : out
    if (val === undefined || val === null) return
    if (isSecretNode(target)) {
      if (typeof val === "string" && val.length > 0) {
        setBySegments(out, segs, SECRET_MASK)
      }
      return
    }
    if (target.properties && typeof val === "object") {
      for (const [k, child] of Object.entries(target.properties)) {
        walk(child, [...segs, k])
      }
    }
  }
  walk(plain, [])
  return out as T
}

/** 在保存配置前，若新配置中的敏感字段仍为掩码哨兵 `••••••••`，自动还原磁盘中已有的真实密钥 */
export function restoreRedactedSecrets<T>(
  rootSchema: unknown,
  incoming: T,
  existingOnDisk: Record<string, any> | undefined,
): T {
  if (!incoming || typeof incoming !== "object" || !existingOnDisk) return incoming
  const plain = toPlainJsonSchema(rootSchema)
  const out = structuredClone(incoming) as Record<string, any>

  const walk = (node: PhiliaJsonSchema, segs: string[]) => {
    const eff = segs.length ? resolveEffectiveFieldSchema(node, out, segs.slice(0, -1)) : node
    const target = eff ?? node
    const val = segs.length ? getBySegments(out, segs) : out
    if (isSecretNode(target)) {
      if (val === SECRET_MASK) {
        const oldVal = getBySegments(existingOnDisk, segs)
        if (typeof oldVal === "string") setBySegments(out, segs, oldVal)
        else deleteBySegments(out, segs)
      }
      return
    }
    if (target.properties && val && typeof val === "object") {
      for (const [k, child] of Object.entries(target.properties)) {
        walk(child, [...segs, k])
      }
    }
  }
  walk(plain, [])
  return out as T
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v) && !(v instanceof URL)
}

function normalizeComparable(v: unknown): unknown {
  if (v instanceof URL) return v.toString()
  if (Array.isArray(v)) return v.map(normalizeComparable)
  if (isPlainRecord(v)) {
    const out: Record<string, unknown> = {}
    for (const [k, child] of Object.entries(v)) {
      if (child !== undefined) out[k] = normalizeComparable(child)
    }
    return out
  }
  return v
}

/**
 * 使用 `eemeli/yaml` Document AST 原地合并配置变更，最大程度保留用户在 `config.yml` 中手写的注释与空行。
 */
export function updateYamlPreservingComments(
  rawYaml: string,
  nextConfig: Record<string, unknown>,
): string {
  const sanitizedNext = normalizeComparable(nextConfig) as Record<string, unknown>
  if (!rawYaml.trim()) return YAML.stringify(sanitizedNext)

  let doc: YAML.Document
  try {
    doc = YAML.parseDocument(rawYaml)
    if (doc.errors.length > 0) return YAML.stringify(sanitizedNext)
  } catch {
    return YAML.stringify(sanitizedNext)
  }

  const currentJs = doc.toJS({ maxAliasCount: 50 })
  if (!isPlainRecord(currentJs)) return YAML.stringify(sanitizedNext)

  const syncMap = (
    curObj: Record<string, unknown>,
    nextObj: Record<string, unknown>,
    path: string[],
  ) => {
    for (const key of Object.keys(curObj)) {
      if (!(key in nextObj) || nextObj[key] === undefined) {
        const keyPath = [...path, key]
        if (doc.hasIn(keyPath)) doc.deleteIn(keyPath)
      }
    }
    for (const [key, nextVal] of Object.entries(nextObj)) {
      if (nextVal === undefined) continue
      const keyPath = [...path, key]
      const curVal = curObj[key]
      if (isPlainRecord(curVal) && isPlainRecord(nextVal)) {
        syncMap(curVal, nextVal, keyPath)
      } else if (JSON.stringify(curVal) !== JSON.stringify(nextVal)) {
        doc.setIn(keyPath, nextVal)
      }
    }
  }

  syncMap(currentJs, sanitizedNext, [])
  return doc.toString()
}

/** 同目录临时文件 + `fsync` + `rename` 原子写回 `config.yml`（兼容 Docker 单文件挂载 `EBUSY` 回退） */
export async function writeConfigYamlAtomic(
  filePath: string,
  nextConfig: Record<string, unknown>,
  existingRawYaml?: string,
): Promise<string> {
  const prevRaw =
    existingRawYaml ??
    (fss.existsSync(filePath) ? await fs.readFile(filePath, "utf8").catch(() => "") : "")
  const nextText = updateYamlPreservingComments(prevRaw, nextConfig)
  const dir = Path.dirname(Path.resolve(filePath))
  await fs.mkdir(dir, { recursive: true })
  const tmpPath = Path.join(dir, `.${Path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  try {
    const fh = await fs.open(tmpPath, "w", 0o600)
    try {
      await fh.writeFile(nextText, "utf8")
      await fh.sync().catch(() => {})
    } finally {
      await fh.close()
    }
    try {
      await fs.rename(tmpPath, filePath)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === "EBUSY" || code === "EXDEV" || code === "EPERM") {
        await fs.writeFile(filePath, nextText, "utf8")
        await fs.rm(tmpPath, { force: true }).catch(() => {})
      } else {
        throw err
      }
    }
  } finally {
    await fs.rm(tmpPath, { force: true }).catch(() => {})
  }
  return nextText
}

// ==================== Built-in Reusable Schema Fragments ====================

export const LOGGER_LEVEL_OPTIONS: PhiliaOptionItem[] = [
  "ALL",
  "TRACE",
  "DEBUG",
  "INFO",
  "WARN",
  "ERROR",
  "FATAL",
  "MARK",
  "OFF",
].map(v => ({ label: v, value: v }))

export function createLoggerConfigSchema() {
  return Type.Optional(
    withPhilia(
      Type.Object({
        level: Type.Optional(
          withPhilia(
            Type.Union([
              Type.Literal("ALL"),
              Type.Literal("TRACE"),
              Type.Literal("DEBUG"),
              Type.Literal("INFO"),
              Type.Literal("WARN"),
              Type.Literal("ERROR"),
              Type.Literal("FATAL"),
              Type.Literal("MARK"),
              Type.Literal("OFF"),
            ]),
            {
              title: "日志等级",
              prompt: "请选择项目日志等级",
              widget: "select",
              options: LOGGER_LEVEL_OPTIONS,
              omitIfEmpty: true,
              group: "日志与管理",
              order: 90,
            },
          ),
        ),
      }),
      {
        title: "日志配置",
        group: "日志与管理",
        skipInWizard: true,
        order: 90,
      },
    ),
  )
}

export function createCommandConfigSchema() {
  return withPhilia(
    Type.Object({
      prefix: withPhilia(Type.String({ default: "/" }), {
        title: "命令前缀",
        prompt: "请输入命令前缀:",
        widget: "text",
        group: "命令插件配置",
        order: 10,
      }),
      split: withPhilia(Type.String({ default: " " }), {
        title: "命令分隔符",
        prompt: "请输入命令分隔符:",
        widget: "text",
        group: "命令插件配置",
        order: 11,
      }),
    }),
    {
      title: "命令插件配置",
      group: "命令插件配置",
      order: 10,
    },
  )
}

export function createPhiliaRpcSchema(
  connectType: "Impl" | "App",
  lockedRole?: "Server" | "Client",
) {
  const sourceName = connectType === "Impl" ? "socket-servers-impl" : "socket-servers-app"
  return withPhilia(
    Type.Object({
      name: withPhilia(Type.String({ minLength: 1, default: "Philia" }), {
        title: "Philia 通信端名称",
        prompt: "请输入 Philia 通信端名称:",
        widget: "text",
        skipInWizard: true,
        group: "Philia RPC 通信",
        order: 50,
      }),
      type: withPhilia(
        Type.Union([Type.Literal("Socket"), Type.Literal("WebSocket")], { default: "Socket" }),
        {
          title: "Philia 协议类型",
          prompt: "请选择 Philia 协议类型",
          widget: "select",
          options: [
            { label: "Socket", value: "Socket" },
            { label: "WebSocket", value: "WebSocket" },
          ],
          group: "Philia RPC 通信",
          order: 51,
        },
      ),
      role: withPhilia(
        Type.Union([Type.Literal("Server"), Type.Literal("Client")], {
          default: lockedRole ?? (connectType === "App" ? "Server" : "Client"),
        }),
        {
          title: "Philia 协议端类型",
          prompt: "请选择 Philia 协议端类型",
          widget: "select",
          options: [
            { label: "服务端", value: "Server" },
            { label: "客户端", value: "Client" },
          ],
          ...(lockedRole
            ? {
                readonly: true,
                skipInWizard: true,
              }
            : {}),
          group: "Philia RPC 通信",
          order: 52,
        },
      ),
      path: Type.Optional(
        withPhilia(
          Type.Union([
            Type.String(),
            Type.Integer({ minimum: 1, maximum: 65535 }),
            Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
          ]),
          {
            title: "Philia 连接/监听地址",
            group: "Philia RPC 通信",
            order: 53,
            variants: [
              {
                when: [
                  { path: "./type", equals: "Socket" },
                  { path: "./role", equals: "Server" },
                ],
                schema: {
                  type: "string",
                  title: "Socket 监听路径",
                  description: "留空默认使用项目目录下的 Philia 套接字，也可填 tcp://host:port",
                  "x-philia": {
                    title: "Socket 监听路径",
                    prompt: "请输入 Socket 监听路径 (留空默认 Philia):",
                    placeholder: "Philia 或 tcp://127.0.0.1:2536",
                    widget: "text",
                    omitIfEmpty: true,
                    skipInWizard: true,
                  },
                },
              },
              {
                when: [
                  { path: "./type", equals: "Socket" },
                  { path: "./role", equals: "Client" },
                ],
                schema: {
                  type: "array",
                  minItems: 1,
                  items: { type: "string", minLength: 1 },
                  title: "连接的 Socket 服务端项目",
                  "x-philia": {
                    title: "连接的 Socket 服务端项目",
                    prompt: "请选择项目",
                    widget: "multiselect",
                    source: sourceName,
                    allowCustom: true,
                    customPrompt: "请输入 Philia Socket 服务器地址，多个按半角逗号分隔:",
                    customSeparator: ",",
                    customTransform: "socket-uri",
                  },
                },
              },
              {
                when: [
                  { path: "./type", equals: "WebSocket" },
                  { path: "./role", equals: "Server" },
                ],
                schema: {
                  type: "integer",
                  minimum: 1,
                  maximum: 65535,
                  default: 2536,
                  title: "WebSocket 监听端口",
                  "x-philia": {
                    title: "WebSocket 监听端口",
                    prompt: "请输入 Philia WebSocket 服务器监听端口:",
                    widget: "port",
                  },
                },
              },
              {
                when: [
                  { path: "./type", equals: "WebSocket" },
                  { path: "./role", equals: "Client" },
                ],
                schema: {
                  type: "array",
                  minItems: 1,
                  items: { type: "string", minLength: 1, format: "ws-url" },
                  default: ["ws://localhost:2536"],
                  title: "WebSocket 服务端地址列表",
                  "x-philia": {
                    title: "WebSocket 服务端地址列表",
                    prompt: "请输入 Philia WebSocket 服务器地址，多个按半角逗号分隔:",
                    widget: "tags",
                    customSeparator: ",",
                  },
                },
              },
            ],
          },
        ),
      ),
      http: Type.Optional(
        withPhilia(
          Type.Object({
            port: withPhilia(Type.Integer({ minimum: 1, maximum: 65535 }), {
              title: "HTTP RPC 附加端口",
              prompt: "请输入 HTTP RPC 监听端口:",
              widget: "port",
            }),
            path: Type.Optional(
              withPhilia(Type.String(), {
                title: "HTTP 路由前缀",
                placeholder: "/philia",
                widget: "text",
                omitIfEmpty: true,
              }),
            ),
            access_token: Type.Optional(
              withPhilia(Type.String(), {
                title: "HTTP Bearer Token",
                widget: "password",
                secret: true,
                omitIfEmpty: true,
              }),
            ),
          }),
          {
            title: "附加 HTTP RPC 服务",
            group: "Philia RPC 通信",
            skipInWizard: true,
            when: { path: "./role", equals: "Server" },
            order: 54,
          },
        ),
      ),
      opts: Type.Optional(
        withPhilia(Type.Record(Type.String(), Type.Any()), {
          title: "底层连接参数",
          widget: "hidden",
          readonly: true,
          skipInWizard: true,
        }),
      ),
      logger: createLoggerConfigSchema(),
    }),
    {
      title: "Philia RPC 通信配置",
      group: "Philia RPC 通信",
      order: 50,
      ...(lockedRole
        ? {
            locks: [
              {
                targetPath: "/role",
                value: lockedRole,
                reason: `当前协议模式固定使用 ${lockedRole}`,
              },
            ],
          }
        : {}),
    },
  )
}
