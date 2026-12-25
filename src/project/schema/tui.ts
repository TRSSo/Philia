import * as inquirer from "@inquirer/prompts"
import { ulid } from "ulid"
import { selectArray } from "#util/tui.js"
import {
  type ActiveFieldLock,
  collectActiveLocks,
  deleteBySegments,
  evaluateCondition,
  formatSocketCustomItem,
  getBySegments,
  joinPointer,
  normalizeConfigWithSchema,
  type PhiliaJsonSchema,
  type PhiliaOptionItem,
  resolveEffectiveFieldSchema,
  SECRET_MASK,
  setBySegments,
  toPlainJsonSchema,
  validateConfigSchema,
} from "./index.js"

export type DynamicSourceProvider = (sourceName: string) => Promise<PhiliaOptionItem[]>

export interface TuiSchemaContext {
  resolveSource?: DynamicSourceProvider
  initialValues?: Record<string, any>
}

function formatPreviewValue(val: unknown, isSecret = false): string {
  if (val === undefined || val === null || val === "") return "(未设置)"
  if (isSecret) return SECRET_MASK
  if (Array.isArray(val)) return val.length ? val.join(", ") : "(空列表)"
  if (val instanceof URL) return val.toString()
  if (typeof val === "object") return JSON.stringify(val)
  return String(val)
}

async function promptLeafField(
  fieldSchema: PhiliaJsonSchema,
  currentValue: unknown,
  ctx: TuiSchemaContext,
  isWizard: boolean,
  isRequired: boolean,
): Promise<unknown> {
  const ext = fieldSchema["x-philia"] ?? {}
  const message = ext.prompt ?? ext.title ?? fieldSchema.title ?? "请输入配置值:"
  const widget = ext.widget

  // 1. Dynamic source multiselect (e.g. Philia Socket Client project selector + custom option)
  if (widget === "multiselect" || (fieldSchema.type === "array" && ext.source)) {
    const dynamicItems = (ext.source && (await ctx.resolveSource?.(ext.source))) ?? []
    const tupleList: [string, string][] = dynamicItems.map(item => [String(item.value), item.label])
    const customSym = Symbol("custom") as unknown as string
    if (ext.allowCustom) {
      tupleList.push([customSym, "自定义"])
    }
    const picked = await inquirer.checkbox<string>({
      message,
      choices: selectArray(tupleList),
    })
    const result = [...picked]
    const customIdx = result.indexOf(customSym)
    if (customIdx !== -1) {
      result.splice(customIdx, 1)
      const sep = ext.customSeparator ?? ","
      const rawCustom = await inquirer.input({
        message: ext.customPrompt ?? "请输入自定义项，多个按半角逗号分隔:",
      })
      const parsed = rawCustom
        .split(sep)
        .map(s => s.trim())
        .filter(Boolean)
        .map(s => (ext.customTransform === "socket-uri" ? formatSocketCustomItem(s) : s))
      result.push(...parsed)
    }
    if ((fieldSchema.minItems ?? 0) > 0 && result.length < (fieldSchema.minItems ?? 1)) {
      throw TypeError("连接地址不能为空")
    }
    return result
  }

  // 2. Comma-separated tags array (e.g. WebSocket Client URLs)
  if (widget === "tags" || fieldSchema.type === "array") {
    const sep = ext.customSeparator ?? ","
    const defArr = Array.isArray(currentValue)
      ? currentValue
      : Array.isArray(fieldSchema.default)
        ? fieldSchema.default
        : []
    const defStr = defArr.length ? defArr.join(", ") : undefined
    const raw = await inquirer.input({
      message,
      ...(defStr !== undefined ? { default: defStr } : {}),
      required: isRequired || (fieldSchema.minItems ?? 0) > 0,
    })
    const list = raw
      .split(sep)
      .map(s => s.trim())
      .filter(Boolean)
    if ((fieldSchema.minItems ?? 0) > 0 && list.length < (fieldSchema.minItems ?? 1)) {
      throw TypeError("列表不能为空")
    }
    return list
  }

  // 3. Select / Enum / Literal Union
  const enumChoices: PhiliaOptionItem[] =
    ext.options ??
    (Array.isArray(fieldSchema.enum)
      ? fieldSchema.enum.map(v => ({ label: String(v), value: v as string | number | boolean }))
      : Array.isArray(fieldSchema.anyOf) && fieldSchema.anyOf.every(x => x.const !== undefined)
        ? fieldSchema.anyOf.map(x => ({
            label: String(x.title ?? x.const),
            value: x.const as string | number | boolean,
          }))
        : [])

  if (widget === "select" || enumChoices.length > 0) {
    const hasNamedPairs = Boolean(ext.options?.some(o => o.label !== String(o.value)))
    const choices = hasNamedPairs
      ? enumChoices.map(o => ({
          name: o.label,
          value: o.value,
          ...(o.description ? { description: o.description } : {}),
        }))
      : selectArray(enumChoices.map(o => o.value))
    const rawDef = currentValue ?? fieldSchema.default
    const def =
      typeof rawDef === "string" || typeof rawDef === "number" || typeof rawDef === "boolean"
        ? rawDef
        : undefined
    return inquirer.select<string | number | boolean>({
      message,
      choices,
      ...(def !== undefined ? { default: def } : {}),
    })
  }

  // 4. Boolean
  if (widget === "checkbox" || fieldSchema.type === "boolean") {
    const def =
      typeof currentValue === "boolean"
        ? currentValue
        : typeof fieldSchema.default === "boolean"
          ? fieldSchema.default
          : false
    return inquirer.confirm({ message, default: def })
  }

  // 5. Number / Integer / Port
  if (
    widget === "port" ||
    widget === "number" ||
    fieldSchema.type === "integer" ||
    fieldSchema.type === "number"
  ) {
    const def =
      typeof currentValue === "number"
        ? currentValue
        : typeof fieldSchema.default === "number"
          ? fieldSchema.default
          : undefined
    return inquirer.number({
      message,
      ...(fieldSchema.minimum !== undefined ? { min: fieldSchema.minimum } : {}),
      ...(fieldSchema.maximum !== undefined ? { max: fieldSchema.maximum } : {}),
      ...(def !== undefined && !isWizard ? { default: def } : {}),
      required: isRequired,
    })
  }

  // 6. Secret / Password
  if (ext.secret || widget === "password" || fieldSchema.format === "password") {
    if (typeof (inquirer as Record<string, unknown>).password === "function") {
      const val = await inquirer.password({ message, mask: "*" })
      if (!val && typeof currentValue === "string" && !isWizard) return currentValue
      return val
    }
    const val = await inquirer.input({ message })
    if (!val && typeof currentValue === "string" && !isWizard) return currentValue
    return val
  }

  // 7. URL / Text
  const def =
    typeof currentValue === "string"
      ? currentValue
      : typeof fieldSchema.default === "string"
        ? fieldSchema.default
        : undefined
  const isUrlField =
    widget === "url" ||
    fieldSchema.format === "url" ||
    fieldSchema.format === "uri" ||
    fieldSchema.format === "http-url" ||
    fieldSchema.format === "ws-url"

  return inquirer.input({
    message,
    ...(def !== undefined ? { default: def } : {}),
    required: isRequired && !ext.omitIfEmpty,
    ...(isUrlField
      ? {
          validate(input: string) {
            if (!input && ext.omitIfEmpty && !isRequired) return true
            try {
              new URL(input)
              return true
            } catch {
              return "请输入正确的URL"
            }
          },
        }
      : {}),
  })
}

/**
 * 基于声明式 JSON Schema + `x-philia` 运行交互式 TUI 创建向导。
 */
export async function renderCreateWizard<T extends Record<string, any>>(
  rootSchema: unknown,
  ctx: TuiSchemaContext = {},
): Promise<T> {
  const plain = toPlainJsonSchema(rootSchema)
  const draft: Record<string, any> = structuredClone(ctx.initialValues ?? {})

  const walkObject = async (node: PhiliaJsonSchema, segs: string[]) => {
    if (!node.properties) return
    const reqSet = new Set(node.required ?? [])
    const entries = Object.entries(node.properties).sort(
      (a, b) => (a[1]["x-philia"]?.order ?? 100) - (b[1]["x-philia"]?.order ?? 100),
    )

    for (const [key, rawChild] of entries) {
      const fieldSegs = [...segs, key]
      const ptr = joinPointer(fieldSegs)
      const activeLocks = collectActiveLocks(plain, draft)
      if (activeLocks.has(ptr)) {
        setBySegments(draft, fieldSegs, structuredClone(activeLocks.get(ptr)!.value))
        continue
      }

      const eff = resolveEffectiveFieldSchema(rawChild, draft, segs)
      if (!eff) continue
      const ext = eff["x-philia"] ?? {}

      if (ext.autoGenerate === "ulid") {
        if (!getBySegments(draft, fieldSegs)) setBySegments(draft, fieldSegs, ulid())
        continue
      }

      if (ext.readonly || ext.widget === "hidden" || ext.skipInWizard) {
        if (getBySegments(draft, fieldSegs) === undefined && eff.default !== undefined) {
          setBySegments(draft, fieldSegs, structuredClone(eff.default))
        }
        continue
      }

      if (eff.type === "object" && eff.properties) {
        await walkObject(eff, fieldSegs)
        // Populate Philia opts.meta.id automatically on create to match Philia.Project.createConfig
        if (key === "philia" || ptr === "/philia") {
          const philiaObj = getBySegments(draft, fieldSegs) as Record<string, any> | undefined
          if (philiaObj && !philiaObj.opts?.meta?.id) {
            philiaObj.opts = { ...philiaObj.opts, meta: { ...philiaObj.opts?.meta, id: ulid() } }
          }
        }
        continue
      }

      const currentVal = getBySegments(draft, fieldSegs)
      const answer = await promptLeafField(eff, currentVal, ctx, true, reqSet.has(key))
      if (
        ext.omitIfEmpty &&
        !reqSet.has(key) &&
        (answer === "" || answer === undefined || answer === null)
      ) {
        deleteBySegments(draft, fieldSegs)
      } else if (answer !== undefined) {
        setBySegments(draft, fieldSegs, answer)
      }
    }
  }

  await walkObject(plain, [])
  if (plain.properties?.opts && !draft.opts?.meta?.id && draft.type && draft.role) {
    draft.opts = { ...draft.opts, meta: { ...draft.opts?.meta, id: ulid() } }
  }
  return normalizeConfigWithSchema(plain, draft, { isCreate: true, applyDefaults: true }) as T
}

interface EditableLeafEntry {
  pointer: string
  segments: string[]
  label: string
  group: string
  schema: PhiliaJsonSchema
  required: boolean
  lock?: ActiveFieldLock
}

function collectEditableLeaves(
  plain: PhiliaJsonSchema,
  draft: Record<string, any>,
): EditableLeafEntry[] {
  const locks = collectActiveLocks(plain, draft)
  const items: EditableLeafEntry[] = []

  const walk = (node: PhiliaJsonSchema, segs: string[], groupName: string) => {
    if (!node.properties) return
    const reqSet = new Set(node.required ?? [])
    const entries = Object.entries(node.properties).sort(
      (a, b) => (a[1]["x-philia"]?.order ?? 100) - (b[1]["x-philia"]?.order ?? 100),
    )

    for (const [key, rawChild] of entries) {
      const fieldSegs = [...segs, key]
      const ptr = joinPointer(fieldSegs)
      const rawExt = rawChild["x-philia"] ?? {}
      if (!evaluateCondition(rawExt.when, draft, segs)) continue

      const eff = resolveEffectiveFieldSchema(rawChild, draft, segs)
      if (!eff) continue
      const ext = eff["x-philia"] ?? {}
      if (ext.widget === "hidden" || ext.autoGenerate === "ulid") continue
      if (ext.readonly && !locks.has(ptr)) continue

      const group = ext.group ?? groupName
      if (eff.type === "object" && eff.properties) {
        walk(eff, fieldSegs, ext.title ?? eff.title ?? group)
        continue
      }

      items.push({
        pointer: ptr,
        segments: fieldSegs,
        label: ext.title ?? eff.title ?? fieldSegs.join("."),
        group,
        schema: eff,
        required: reqSet.has(key),
        lock: locks.get(ptr),
      })
    }
  }

  walk(plain, [], "基础配置")
  return items
}

/**
 * 基于声明式 JSON Schema + `x-philia` 渲染 TUI `⚙️ 设置` 交互编辑菜单，支持逐项修改、联动锁定与校验。
 * 返回修改后的新配置对象；若用户选择放弃更改则返回 `undefined`。
 */
export async function renderSettingsMenu<T extends Record<string, any>>(
  rootSchema: unknown,
  existingConfig: T,
  ctx: TuiSchemaContext = {},
): Promise<T | undefined> {
  const plain = toPlainJsonSchema(rootSchema)
  let draft: Record<string, any> = normalizeConfigWithSchema(
    plain,
    structuredClone(existingConfig),
    { isCreate: false, applyDefaults: false },
  )

  for (;;) {
    const leaves = collectEditableLeaves(plain, draft)
    const choices: Array<{ name: string; value: string; description?: string }> = leaves.map(
      (item, idx) => {
        const val = getBySegments(draft, item.segments)
        const isSecret = Boolean(
          item.schema["x-philia"]?.secret || item.schema["x-philia"]?.widget === "password",
        )
        const lockTag = item.lock ? " 🔒" : ""
        return {
          name: `${idx + 1}. [${item.group}] ${item.label}${lockTag}: ${formatPreviewValue(val, isSecret)}`,
          value: item.pointer,
          ...(item.lock?.reason
            ? { description: item.lock.reason }
            : item.schema.description
              ? { description: item.schema.description }
              : {}),
        }
      },
    )

    choices.push(
      { name: "💾 保存配置更改", value: "__save__" },
      { name: "🔙 放弃更改并返回", value: "__cancel__" },
    )

    const picked = await inquirer.select<string>({
      message: "请选择要修改的配置项",
      choices,
      pageSize: Math.min(choices.length + 2, 18),
    })

    if (picked === "__cancel__") return undefined
    if (picked === "__save__") {
      draft = normalizeConfigWithSchema(plain, draft, { isCreate: false, applyDefaults: false })
      const check = validateConfigSchema(plain, draft)
      if (!check.valid) {
        const summary = check.errors.map(e => `${e.path}: ${e.message}`).join("; ")
        throw TypeError(`配置校验未通过: ${summary}`)
      }
      return draft as T
    }

    const entry = leaves.find(l => l.pointer === picked)
    if (!entry || entry.lock) continue

    const currentVal = getBySegments(draft, entry.segments)
    const nextVal = await promptLeafField(entry.schema, currentVal, ctx, false, entry.required)
    if (
      entry.schema["x-philia"]?.omitIfEmpty &&
      !entry.required &&
      (nextVal === "" || nextVal === undefined || nextVal === null)
    ) {
      deleteBySegments(draft, entry.segments)
    } else {
      setBySegments(draft, entry.segments, nextVal)
    }

    // Re-apply cross-field locks immediately (e.g. switching OneBotv11 ws -> ws-reverse)
    draft = normalizeConfigWithSchema(plain, draft, { isCreate: false, applyDefaults: false })
  }
}
