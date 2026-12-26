import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import Path from "node:path"
import type Client from "../connect/common/client.js"
import { type IConfig, Project } from "../plugin/app.js"
import type { BaseContext, PermissionConfig } from "../plugin/context.js"
import type { Plugin as PluginDef } from "../plugin/type.js"
import type { Event, Message } from "../protocol/type/index.js"

export interface RecordedMessage {
  target: unknown
  message: Message.Message
  raw: Record<string, unknown>
}

export interface RecordedApiCall {
  type: string
  params: Record<string, unknown>
}

export interface TestHostOptions {
  selfId?: string
  selfName?: string
  dataDir?: string
  commandPrefix?: string
  commandSplit?: string
  permission?: PermissionConfig
  apiHandler?: (type: string, params: Record<string, unknown>) => Promise<unknown> | unknown
}

export interface TestHost {
  project: Project
  dataDir: string
  sentMessages: RecordedMessage[]
  apiCalls: RecordedApiCall[]
  sendMessage(input: {
    text?: string
    message?: Message.MessageSegment[]
    userId?: string
    userName?: string
    groupId?: string
    groupName?: string
    role?: "owner" | "admin" | "member"
    messageId?: string
  }): Promise<unknown>
  sendNotice(notice: Record<string, unknown>): Promise<unknown>
  sendRequest(request: Record<string, unknown>): Promise<unknown>
  waitForHook(timeoutMs?: number): Promise<void>
  cleanup(): Promise<void>
  [Symbol.asyncDispose](): Promise<void>
}

export async function createTestHost(
  plugins: PluginDef | PluginDef[],
  opts: TestHostOptions = {},
): Promise<TestHost> {
  const ownDataDir = !opts.dataDir
  const dataDir = opts.dataDir ?? (await mkdtemp(Path.join(tmpdir(), "philia-test-")))
  const sentMessages: RecordedMessage[] = []
  const apiCalls: RecordedApiCall[] = []
  let seq = 1
  const selfId = opts.selfId ?? "10000"
  const selfName = opts.selfName ?? "TestBot"

  const handleApi = async (type: string, params: Record<string, unknown>): Promise<unknown> => {
    apiCalls.push({ type, params })
    if (opts.apiHandler) {
      const custom = await opts.apiHandler(type, params)
      if (custom !== undefined) return custom
    }
    if (
      type === "sendMsg" ||
      type === "send_msg" ||
      type === "sendGroupMsg" ||
      type === "sendPrivateMsg"
    ) {
      const msg = (params.message ?? params.msg ?? []) as Message.Message
      sentMessages.push({
        target: params.scene ?? params.id ?? params.group_id ?? params.user_id,
        message: msg,
        raw: params,
      })
      return { id: String(seq++), time: Math.floor(Date.now() / 1000) }
    }
    if (type === "getSelfInfo") {
      return { id: selfId, name: selfName }
    }
    if (type === "getVersion") {
      return { name: "philia-test", version: "0.0.1" }
    }
    return {}
  }

  const config: IConfig = {
    id: "test-app",
    name: "TestApp",
    logger: { level: "error" },
    command: {
      prefix: opts.commandPrefix ?? "",
      split: opts.commandSplit ?? " ",
    },
    philia: {
      name: "TestPhilia",
      role: "Client",
      type: "WebSocket",
      path: [],
    },
    dataDir,
    permission: opts.permission,
  } as unknown as IConfig

  const project = new Project(config, [])
  const list = Array.isArray(plugins) ? plugins : [plugins]

  project.plugin.loaded = true
  await project.plugin.loadPolicies()
  for (const def of list) {
    const pluginWithLogger = {
      ...def,
      logger: project.plugin.makeLogger(project.plugin.ctx.logger, def.name),
    }
    const id = def.name
    const policy = project.plugin.policies.get(id) ?? {}
    project.plugin.registry.set(id, {
      id,
      key: `<memory>::${id}`,
      plugin: pluginWithLogger,
      enabled: policy.enabled ?? true,
      policy: { ...policy, enabled: policy.enabled ?? true },
    })
  }
  ;(project.plugin as unknown as { rebuildDispatchTables(): void }).rebuildDispatchTables()

  const mockClient = {
    meta: {
      local: { id: "test-app", role: "App", boot_id: "test-boot-app" },
      remote: { id: "test-impl", role: "Impl", boot_id: "test-boot-impl" },
    },
    request: async (type: string, data: Record<string, unknown> = {}) => handleApi(type, data),
    send: async (type: string, data: Record<string, unknown> = {}) => handleApi(type, data),
  } as unknown as Client

  const botCtx = {
    logger: project.logger,
    ctx_map: project.ctx_map,
    client: mockClient,
    self_info: { id: selfId, name: selfName },
    bot_info: { id: selfId, name: selfName },
    api: new Proxy(
      {},
      {
        get(_target, prop) {
          if (typeof prop !== "string") return undefined
          return async (params: Record<string, unknown> = {}) => handleApi(prop, params)
        },
      },
    ),
  } as unknown as BaseContext

  project.ctx_map.set(mockClient, botCtx)
  await project.plugin.execStart()
  await project.plugin.execConnect(botCtx)

  const dispatchEvent = async (event: Record<string, unknown>) => {
    const ev = {
      ...event,
      seq: (event.seq as number | undefined) ?? seq++,
      time: (event.time as number | undefined) ?? Math.floor(Date.now() / 1000),
    } as unknown as Event.Event
    return project.event.handle(ev, mockClient)
  }

  let cleaned = false
  const cleanup = async () => {
    if (cleaned) return
    cleaned = true
    await project.plugin.execClose(botCtx)
    await project.plugin.execStop()
    if (ownDataDir) {
      await rm(dataDir, { recursive: true, force: true })
    }
  }

  return {
    project,
    dataDir,
    sentMessages,
    apiCalls,
    async sendMessage(input) {
      const segments: Message.Message = input.message ?? [{ type: "text", data: input.text ?? "" }]
      const userId = input.userId ?? "123456"
      const userName = input.userName ?? "TestUser"
      const messageId = input.messageId ?? String(seq++)
      const base = {
        type: "message",
        id: messageId,
        message: segments,
        user: {
          id: userId,
          name: userName,
          ...(input.groupId ? { role: input.role ?? "member" } : {}),
        },
      }
      if (input.groupId) {
        return dispatchEvent({
          ...base,
          scene: "group",
          group: {
            id: input.groupId,
            name: input.groupName ?? `Group ${input.groupId}`,
          },
        })
      }
      return dispatchEvent({ ...base, scene: "private" })
    },
    async sendNotice(notice) {
      return dispatchEvent({ type: "notice", ...notice })
    },
    async sendRequest(request) {
      return dispatchEvent({ type: "request", ...request })
    },
    async waitForHook(timeoutMs = 50) {
      await new Promise(resolve => setTimeout(resolve, timeoutMs))
    },
    cleanup,
    async [Symbol.asyncDispose]() {
      await cleanup()
    },
  }
}
