import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import fs from "node:fs/promises"
import { registerHooks } from "node:module"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"

const prompts = {
  select: async () => undefined,
  confirm: async () => false,
  input: async () => "",
  number: async () => 2536,
  checkbox: async () => [],
  password: async () => "",
}

globalThis.__philiaSchemaTui = {
  select: (...a) => prompts.select(...a),
  confirm: (...a) => prompts.confirm(...a),
  input: (...a) => prompts.input(...a),
  number: (...a) => prompts.number(...a),
  checkbox: (...a) => prompts.checkbox(...a),
  password: (...a) => prompts.password(...a),
  Separator: class Separator {
    constructor(text) {
      this.separator = text
    }
  },
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@inquirer/prompts") {
      return {
        url: "data:text/javascript,export const select = (...a) => globalThis.__philiaSchemaTui.select(...a); export const confirm = (...a) => globalThis.__philiaSchemaTui.confirm(...a); export const input = (...a) => globalThis.__philiaSchemaTui.input(...a); export const number = (...a) => globalThis.__philiaSchemaTui.number(...a); export const checkbox = (...a) => globalThis.__philiaSchemaTui.checkbox(...a); export const password = (...a) => globalThis.__philiaSchemaTui.password(...a); export const Separator = globalThis.__philiaSchemaTui.Separator;",
        shortCircuit: true,
      }
    }
    return nextResolve(specifier, context)
  },
})

const { Project: AppPluginProject } = await import("../../lib/plugin/app.js")
const { Notice } = await import("../../lib/project/manager/index.js")
const { Project: OneBotAppProject } = await import("../../lib/project/project/app/OneBotv11.js")
const { Project: MilkyImplProject } = await import("../../lib/project/project/impl/Milky.js")
const { Project: OneBotImplProject } = await import("../../lib/project/project/impl/OneBotv11.js")
const Schema = await import("../../lib/project/schema/index.js")
const SchemaTui = await import("../../lib/project/schema/tui.js")

test("Built-in projects export Draft 2020-12 JSON Schemas and validate both TS and raw Rust JSON Schemas", () => {
  for (const Cls of [MilkyImplProject, OneBotImplProject, OneBotAppProject, AppPluginProject]) {
    const plain = Schema.toPlainJsonSchema(Cls.getConfigSchema())
    assert.equal(plain.$schema, "https://json-schema.org/draft/2020-12/schema")
    assert.equal(plain.type, "object")
    assert.ok(plain.properties.philia)
  }

  // Raw JSON Schema (as emitted by philia-rs schemars 1.0) validates directly with zero conversion
  const rustEmittedSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    required: ["uin", "passwd"],
    properties: {
      uin: {
        type: "integer",
        minimum: 10000,
        maximum: 4294967295,
        "x-philia": { title: "QQ号", widget: "number" },
      },
      passwd: {
        type: "string",
        "x-philia": { title: "密码", widget: "password", secret: true },
      },
      sign_api_addr: {
        type: "string",
        format: "url",
        "x-philia": { title: "签名地址", omitIfEmpty: true },
      },
    },
  }

  assert.equal(
    Schema.validateConfigSchema(rustEmittedSchema, {
      uin: 123456,
      passwd: "secret",
      sign_api_addr: "https://sign.example.com",
    }).valid,
    true,
  )
  assert.equal(
    Schema.validateConfigSchema(rustEmittedSchema, {
      uin: 99,
      passwd: "secret",
      sign_api_addr: "not-a-url",
    }).valid,
    false,
  )

  const normalized = Schema.normalizeConfigWithSchema(rustEmittedSchema, {
    uin: 123456,
    passwd: "my-password",
    sign_api_addr: "",
  })
  assert.equal("sign_api_addr" in normalized, false)

  const redacted = Schema.redactConfigSecrets(rustEmittedSchema, normalized)
  assert.equal(redacted.passwd, Schema.SECRET_MASK)

  const restored = Schema.restoreRedactedSecrets(rustEmittedSchema, redacted, normalized)
  assert.equal(restored.passwd, "my-password")
})

test("OneBotv11 Impl schema enforces ws-reverse -> philia.role Client lock and renderSettingsMenu edits cleanly", async () => {
  const schema = OneBotImplProject.getConfigSchema("OneBotv11")
  const normalized = Schema.normalizeConfigWithSchema(
    schema,
    {
      name: "OneBotv11",
      server: { type: "ws-reverse", path: 2536 },
      philia: { name: "Philia", type: "Socket", role: "Server", path: ["App/Bot"] },
    },
    { isCreate: true },
  )
  assert.ok(normalized.id)
  assert.equal(normalized.philia.role, "Client")

  // Drive renderSettingsMenu to switch port from 2536 -> 2600 and save
  const menuSteps = ["/server/path", "__save__"]
  prompts.select = async () => menuSteps.shift()
  prompts.number = async () => 2600
  const edited = await SchemaTui.renderSettingsMenu(schema, normalized)
  assert.equal(edited.server.path, 2600)
  assert.equal(edited.philia.role, "Client")
})

test("updateYamlPreservingComments & writeConfigYamlAtomic preserve user comments and blank lines", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-yaml-ast-"))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))
  const cfgPath = path.join(tmpDir, "config.yml")

  const initialYaml = `# 顶部项目说明注释
id: 01JSRN5WPSWXW7P6EHP8Q65FGB
name: Milky
# Milky 服务连接配置
server: http://127.0.0.1:3000 # 行尾注释保留
access_token: old_token
philia:
  name: Milky-Impl
  type: Socket
  role: Server
`
  await fs.writeFile(cfgPath, initialYaml, "utf8")

  await Schema.writeConfigYamlAtomic(cfgPath, {
    id: "01JSRN5WPSWXW7P6EHP8Q65FGB",
    name: "Milky",
    server: "http://127.0.0.1:3001",
    philia: {
      name: "Milky-Impl",
      type: "Socket",
      role: "Server",
    },
  })

  const after = await fs.readFile(cfgPath, "utf8")
  assert.match(after, /# 顶部项目说明注释/)
  assert.match(after, /# Milky 服务连接配置/)
  assert.match(after, /# 行尾注释保留/)
  assert.match(after, /http:\/\/127\.0\.0\.1:3001/)
  assert.doesNotMatch(after, /access_token/)
})

test("NoticeManager v2 supports rich notices, retryable validation failures, and optimistic revision locking", async () => {
  const events = []
  const fakeManager = {
    philia: {
      clients: new Set([
        {
          event: new EventEmitter(),
          request: async (method, payload) => {
            events.push({ method, payload })
          },
        },
      ]),
    },
  }
  const noticeMgr = new Notice(fakeManager)

  let attempts = 0
  const id = noticeMgr.publish({
    name: "滑动验证码",
    desc: "请完成验证并粘贴 Ticket",
    kind: "captcha",
    payload: { kind: "captcha", url: "https://example.com/captcha" },
    maxAttempts: 3,
    sensitive: true,
    handle: async ticket => {
      attempts++
      if (ticket !== "valid-ticket") throw Error("Ticket 校验失败")
      return "登录成功"
    },
  })

  assert.equal(noticeMgr.count(), 1)
  const first = noticeMgr.list()[0]
  assert.equal(first.id, id)
  assert.equal(first.revision, 1)
  assert.equal(first.kind, "captcha")

  // 1st attempt fails -> notice MUST remain alive in retryable_error state with revision 2!
  await assert.rejects(
    () => noticeMgr.handle({ id, data: "wrong-ticket", revision: 1 }, {}),
    /Ticket 校验失败/,
  )
  assert.equal(noticeMgr.count(), 1)
  const afterFail = noticeMgr.list()[0]
  assert.equal(afterFail.state, "retryable_error")
  assert.equal(afterFail.lastError, "Ticket 校验失败")
  assert.equal(afterFail.revision, 2)

  // Stale revision from another browser tab is rejected cleanly
  assert.throws(
    () => noticeMgr.handle({ id, data: "valid-ticket", revision: 1 }, {}),
    /状态已过期/,
  )

  // 2nd attempt with fresh revision succeeds and resolves notice
  const res = await noticeMgr.handle({ id, data: "valid-ticket", revision: 2 }, {})
  assert.equal(res, "登录成功")
  assert.equal(attempts, 2)
  assert.equal(noticeMgr.count(), 0)
  assert.ok(events.some(e => e.method === "updateNotice"))
  assert.ok(events.some(e => e.method === "resolveNotice" && e.payload.state === "resolved"))
})
