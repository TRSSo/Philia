import { ulid } from "ulid"
import { type Client, type as ConnectType } from "#connect/common"
import type { API, Contact, Event, Message } from "#protocol/type"
import type EventHandle from "./event.js"

const CAPTURE_ID_RE = /^vcap:[0-9A-HJKMNP-TV-Z]{26}$/
const MAX_INTERIM_PATTERNS = 32
const MAX_INTERIM_PATTERN_LEN = 256
const MAX_CAPS_PER_SESSION = 256

export const DEFAULT_INTERIM_PATTERNS = [
  "^正在",
  "处理中",
  "渲染中",
  "查询中",
  "获取中",
  "生成中",
  "请稍候",
  "请稍等",
]

export const DESTRUCTIVE_CAPTURE_APIS = new Set<string>([
  "delUser",
  "delGroup",
  "delGroupMember",
  "delMsg",
  "setInfo",
  "setGroupMemberInfo",
  "setSelfInfo",
  "setRequest",
  "delGroupAnnounce",
  "sendGroupAnnounce",
  "delGroupFSFile",
  "renameGroupFSFile",
  "moveGroupFSFile",
  "uploadGroupFSFile",
  "addGroupEssence",
  "delGroupEssence",
  "setGroupJoinType",
  "setMessageRate",
  "sendGroupUserInvite",
  "sendUserLike",
  "sendPoke",
  "writeUni",
  "sendOidb",
  "sendPacket",
  "sendUni",
  "sendOidbSvcTrpcTcp",
  "delRoamingStamp",
  "clearCache",
  "sendMsgForward",
  "setReaction",
  "delReaction",
])

const ROLE_RANK: Record<API.CapabilityRole, number> = {
  member: 0,
  admin: 1,
  owner: 2,
  master: 3,
}

export function normalizeRole(raw?: string): API.CapabilityRole {
  if (raw === "master" || raw === "owner" || raw === "admin" || raw === "member") return raw
  return "member"
}

export function clampCapabilityRole(
  requested?: API.CapabilityRole,
  maxAllowed: API.CapabilityRole = "member",
): API.CapabilityRole {
  const req = normalizeRole(requested)
  return ROLE_RANK[req] <= ROLE_RANK[maxAllowed] ? req : maxAllowed
}

export function meetsRequiredRole(
  actual: API.CapabilityRole,
  required: API.CapabilityRole = "member",
): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required]
}

export function normalizeCapturedMessage(data: Message.Message): Message.MessageSegment[] {
  if (typeof data === "string") return [{ type: "text", data }]
  if (Array.isArray(data)) {
    return data.map(item => (typeof item === "string" ? { type: "text", data: item } : item))
  }
  return data ? [data] : []
}

function clampNumber(val: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(val)))
}

function extractPlainText(segments: unknown): string {
  if (!Array.isArray(segments)) return ""
  let out = ""
  for (const seg of segments) {
    if (typeof seg === "string") {
      out += seg
    } else if (seg && typeof seg === "object") {
      const rec = seg as { type?: string; data?: unknown; message?: unknown }
      if (rec.type === "text" && typeof rec.data === "string") out += rec.data
      else if (Array.isArray(rec.message)) out += extractPlainText(rec.message)
    }
  }
  return out.trim()
}

function hasNonTextMedia(segments: unknown): boolean {
  if (!Array.isArray(segments)) return false
  return segments.some(seg => {
    if (typeof seg === "string") return false
    if (!seg || typeof seg !== "object") return true
    const t = (seg as { type?: unknown }).type
    if (typeof t !== "string" || !t) return true
    return t !== "text" && t !== "at" && t !== "mention" && t !== "reply"
  })
}

export function compileInterimMatchers(patterns?: string[]): RegExp[] {
  const list =
    patterns && patterns.length > 0
      ? patterns.slice(0, MAX_INTERIM_PATTERNS)
      : DEFAULT_INTERIM_PATTERNS
  const out: RegExp[] = []
  for (const pat of list) {
    if (typeof pat !== "string" || !pat.trim() || pat.length > MAX_INTERIM_PATTERN_LEN) continue
    try {
      out.push(new RegExp(pat, "i"))
    } catch {
      // Ignore malformed user regex patterns safely
    }
  }
  return out
}

export function isInterimReply(
  kind: "sendMsg" | "sendMultiMsg",
  segments: Message.MessageSegment[] | Message.Forward[],
  matchers: RegExp[],
): boolean {
  if (kind === "sendMultiMsg") return false
  if (hasNonTextMedia(segments)) return false
  const text = extractPlainText(segments)
  if (!text || text.length > 60) return false
  return matchers.some(re => re.test(text))
}

interface RegisteredProviderCapability {
  descriptor: API.CapabilityDescriptor
  client: Client
  sessionId: string
}

interface ActiveCaptureSession {
  captureId: string
  client: Client
  sessionId: string
  scene: "user" | "group"
  targetId: string
  matchers: RegExp[]
  maxItems: number
  allowForward: boolean
  replies: API.CapturedReplyItem[]
  interimSuppressed: number
  blockedApis: API.BlockedApiItem[]
  startedAtMs: number
  idleSettleMs: number
  tombstoneMs: number
  settled: boolean
  tombstoneUntilMs: number
  initialTimer?: NodeJS.Timeout
  settleTimer?: NodeJS.Timeout
  maxTimer?: NodeJS.Timeout
  tombstoneTimer?: NodeJS.Timeout
  finish: (status: API.SandboxCaptureRes["status"]) => void
}

export default class CapabilityBroker {
  private registry = new Map<string, RegisteredProviderCapability>()
  private sessionIds = new WeakMap<Client, string>()
  private sessionReverse = new Map<string, Client>()
  private activeCaptures = new Map<string, ActiveCaptureSession>()

  constructor(private eventHandle: EventHandle) {
    this.installOnPhiliaHandles()
  }

  getSessionId(client: Client): string {
    let id = this.sessionIds.get(client)
    if (!id) {
      id = client.meta?.remote?.id || `sess_${ulid()}`
      if (this.sessionReverse.has(id) && this.sessionReverse.get(id) !== client) {
        id = `${id}_${ulid().slice(-6)}`
      }
      this.sessionIds.set(client, id)
      this.sessionReverse.set(id, client)
    }
    return id
  }

  getCallerAppName(client?: Client): string {
    return client?.meta?.remote?.name || client?.meta?.remote?.id || "anonymous"
  }

  pruneDisconnected(): void {
    const liveClients = this.eventHandle.philia.clients
    for (const [capId, entry] of this.registry.entries()) {
      if (!entry.client.open || (liveClients.size > 0 && !liveClients.has(entry.client))) {
        this.registry.delete(capId)
      }
    }
    for (const [sid, client] of this.sessionReverse.entries()) {
      if (!client.open && (liveClients.size === 0 || !liveClients.has(client))) {
        this.sessionReverse.delete(sid)
      }
    }
  }

  private captureKey(client: Client, scene: string, targetId: string): string {
    return `${this.getSessionId(client)}::${scene}::${targetId}`
  }

  private findActiveCaptureForCaller(
    client?: Client,
    scene?: string,
    targetId?: string,
  ): ActiveCaptureSession | undefined {
    if (!client) return undefined
    const sid = this.getSessionId(client)
    const now = Date.now()
    if (scene && targetId) {
      const exact = this.activeCaptures.get(`${sid}::${scene}::${targetId}`)
      if (exact && (!exact.settled || now < exact.tombstoneUntilMs)) return exact
    }
    for (const cap of this.activeCaptures.values()) {
      if (cap.sessionId === sid && (!cap.settled || now < cap.tombstoneUntilMs)) {
        if (!scene || !targetId || (cap.scene === scene && cap.targetId === String(targetId))) {
          return cap
        }
      }
    }
    return undefined
  }

  private findAnyActiveCaptureByClient(client?: Client): ActiveCaptureSession | undefined {
    if (!client) return undefined
    const sid = this.getSessionId(client)
    const now = Date.now()
    for (const cap of this.activeCaptures.values()) {
      if (cap.sessionId === sid && !cap.settled && now >= cap.startedAtMs) return cap
    }
    return undefined
  }

  private installOnPhiliaHandles(): void {
    const handles = this.eventHandle.philia.handles as Record<string, unknown>
    if (!handles || typeof handles !== "object") return
    if ((handles as { __capabilityBrokerInstalled?: boolean }).__capabilityBrokerInstalled) return
    Object.defineProperty(handles, "__capabilityBrokerInstalled", {
      value: true,
      enumerable: false,
      configurable: true,
    })

    const bindHandler = (name: string, fn: (data: any, client?: Client) => unknown) => {
      handles[name] = fn
      for (const c of this.eventHandle.philia.clients) {
        c.handle?.set(name, fn)
      }
    }

    bindHandler("capability.register", (req: API.CapabilityRegisterReq, client?: Client) =>
      this.registerCapabilities(req, client),
    )
    bindHandler("capability.unregister", (req: API.CapabilityUnregisterReq, client?: Client) =>
      this.unregisterCapabilities(req, client),
    )
    bindHandler("capability.list", (req?: API.CapabilityListReq) => this.listCapabilities(req))
    bindHandler("capability.invoke", (req: API.CapabilityInvokeReq, client?: Client) =>
      this.invokeCapability(req, client),
    )
    bindHandler("sandbox.capture", (req: API.SandboxCaptureReq, client?: Client) =>
      this.sandboxCapture(req, client),
    )

    const origSendMsg =
      typeof handles.sendMsg === "function"
        ? (handles.sendMsg as (data: API.Req<"sendMsg">, client?: Client) => unknown).bind(handles)
        : undefined
    if (origSendMsg) {
      bindHandler("sendMsg", (data: API.Req<"sendMsg">, client?: Client) => {
        const cap = this.findActiveCaptureForCaller(client, data?.scene, String(data?.id ?? ""))
        if (cap) {
          return this.interceptSend(
            "sendMsg",
            data.scene,
            String(data.id),
            normalizeCapturedMessage(data.data),
            cap,
          )
        }
        return origSendMsg(data, client)
      })
    }

    const origSendMultiMsg =
      typeof handles.sendMultiMsg === "function"
        ? (
            handles.sendMultiMsg as (data: API.Req<"sendMultiMsg">, client?: Client) => unknown
          ).bind(handles)
        : undefined
    if (origSendMultiMsg) {
      bindHandler("sendMultiMsg", (data: API.Req<"sendMultiMsg">, client?: Client) => {
        const cap = this.findActiveCaptureForCaller(client, data?.scene, String(data?.id ?? ""))
        if (cap)
          return this.interceptSend("sendMultiMsg", data.scene, String(data.id), data.data, cap)
        return origSendMultiMsg(data, client)
      })
    }

    for (const method of DESTRUCTIVE_CAPTURE_APIS) {
      const orig =
        typeof handles[method] === "function"
          ? (handles[method] as (data: unknown, client?: Client) => unknown).bind(handles)
          : undefined
      if (!orig) continue
      bindHandler(method, (data: unknown, client?: Client) => {
        const cap = this.findAnyActiveCaptureByClient(client)
        if (cap) {
          cap.blockedApis.push({
            method,
            reason: "blocked_during_sandbox_capture",
            ts_ms: Date.now(),
          })
          throw new ConnectType.CError(
            "PermissionDeniedError",
            `沙盒捕获期间禁止调用写操作接口: ${method}`,
          )
        }
        return orig(data, client)
      })
    }

    const origDefault =
      typeof handles.default === "function"
        ? (handles.default as (name: string, data: unknown, client?: Client) => unknown).bind(
            handles,
          )
        : undefined
    bindHandler("default", (name: string, data: unknown, client?: Client) => {
      if (DESTRUCTIVE_CAPTURE_APIS.has(name)) {
        const cap = this.findAnyActiveCaptureByClient(client)
        if (cap) {
          cap.blockedApis.push({
            method: name,
            reason: "blocked_during_sandbox_capture",
            ts_ms: Date.now(),
          })
          throw new ConnectType.CError(
            "PermissionDeniedError",
            `沙盒捕获期间禁止调用写操作接口: ${name}`,
          )
        }
      }
      if (origDefault) return origDefault(name, data, client)
      throw new ConnectType.CError("NotFoundError", `处理器 ${name} 不存在`)
    })
  }

  private interceptSend(
    kind: "sendMsg" | "sendMultiMsg",
    scene: "user" | "group",
    targetId: string,
    segments: Message.MessageSegment[] | Message.Forward[],
    cap: ActiveCaptureSession,
  ): Message.RSendMsg | Message.RSendMsg[] {
    const nowMs = Date.now()
    const synId = `vcap-reply:${ulid()}`
    const receipt: Message.RSendMsg = { id: synId, time: Math.floor(nowMs / 1000) }

    if (cap.settled) {
      return kind === "sendMultiMsg" ? [receipt] : receipt
    }

    if (kind === "sendMultiMsg" && !cap.allowForward) {
      cap.blockedApis.push({
        method: "sendMultiMsg",
        reason: "forward_disabled_by_capture_filter",
        ts_ms: nowMs,
      })
      throw new ConnectType.CError("PermissionDeniedError", "当前沙盒捕获策略禁止发送合并转发")
    }

    const interim = isInterimReply(kind, segments, cap.matchers)
    if (cap.replies.length < cap.maxItems) {
      cap.replies.push({
        kind,
        scene,
        target_id: targetId,
        segments: structuredClone(segments),
        interim,
        captured_at_ms: nowMs,
        synthetic_message_id: synId,
      })
    }

    if (interim) {
      cap.interimSuppressed++
    } else {
      if (cap.initialTimer) {
        clearTimeout(cap.initialTimer)
        cap.initialTimer = undefined
      }
      if (cap.settleTimer) clearTimeout(cap.settleTimer)
      if (cap.replies.filter(r => !r.interim).length >= cap.maxItems) {
        cap.finish("completed")
      } else {
        cap.settleTimer = setTimeout(() => cap.finish("completed"), cap.idleSettleMs)
        cap.settleTimer.unref?.()
      }
    }

    return kind === "sendMultiMsg" ? [receipt] : receipt
  }

  registerCapabilities(req: API.CapabilityRegisterReq, client?: Client): API.CapabilityRegisterRes {
    if (!client?.open || typeof client.request !== "function") {
      throw new ConnectType.CError(
        "PermissionDeniedError",
        "capability.register 需要已建立的双向长连接会话",
      )
    }
    this.pruneDisconnected()
    const sessionId = this.getSessionId(client)
    const ownerApp = this.getCallerAppName(client)

    if (req?.replace) {
      for (const [id, entry] of this.registry.entries()) {
        if (entry.client === client) this.registry.delete(id)
      }
    }

    let ownedCount = 0
    for (const entry of this.registry.values()) {
      if (entry.client === client && entry.client.open) ownedCount++
    }

    const seenInBatch = new Set<string>()
    const registered: string[] = []
    const rejected: { id: string; reason: string }[] = []

    for (const raw of req?.capabilities ?? []) {
      const id = typeof raw?.id === "string" ? raw.id.trim() : ""
      if (!id || !/^[a-zA-Z0-9._:-]{1,128}$/.test(id)) {
        rejected.push({ id: id || "<empty>", reason: "invalid_capability_id" })
        continue
      }
      if (seenInBatch.has(id)) {
        rejected.push({ id, reason: "duplicate_capability_id_in_batch" })
        continue
      }
      seenInBatch.add(id)
      const existing = this.registry.get(id)
      const alreadyOwnedBySelf = existing?.client === client
      if (existing && existing.client !== client && existing.client.open) {
        rejected.push({ id, reason: "capability_id_owned_by_another_session" })
        continue
      }
      if (!alreadyOwnedBySelf && ownedCount >= MAX_CAPS_PER_SESSION) {
        rejected.push({ id, reason: "session_capability_limit_exceeded" })
        continue
      }
      if (!alreadyOwnedBySelf) ownedCount++
      const descriptor: API.CapabilityDescriptor = {
        id,
        version: typeof raw.version === "string" && raw.version ? raw.version : "1.0.0",
        title: typeof raw.title === "string" && raw.title ? raw.title : id,
        description: typeof raw.description === "string" ? raw.description : "",
        owner_app: ownerApp,
        input_schema:
          raw.input_schema && typeof raw.input_schema === "object" ? raw.input_schema : {},
        ...(raw.output_schema ? { output_schema: raw.output_schema } : {}),
        side_effects: raw.side_effects ?? "read_only",
        required_role: normalizeRole(raw.required_role),
        timeout_ms: clampNumber(raw.timeout_ms, 15_000, 1_000, 120_000),
        ...(Array.isArray(raw.tags) ? { tags: raw.tags.map(String) } : {}),
      }
      this.registry.set(id, { descriptor, client, sessionId })
      registered.push(id)
    }

    return { registered, rejected }
  }

  unregisterCapabilities(
    req: API.CapabilityUnregisterReq,
    client?: Client,
  ): API.CapabilityUnregisterRes {
    if (!client) return { removed: [] }
    const ids = Array.isArray(req?.ids) ? req.ids : []
    const removeAll = ids.length === 0
    const idSet = new Set(ids)
    const removed: string[] = []
    for (const [id, entry] of this.registry.entries()) {
      if (entry.client === client && (removeAll || idSet.has(id))) {
        this.registry.delete(id)
        removed.push(id)
      }
    }
    return { removed }
  }

  listCapabilities(req?: void | API.CapabilityListReq): API.CapabilityListRes {
    this.pruneDisconnected()
    const filter = req ?? {}
    const out: API.CapabilityListItem[] = []
    for (const entry of this.registry.values()) {
      const d = entry.descriptor
      if (filter.owner_app && d.owner_app !== filter.owner_app) continue
      if (
        Array.isArray(filter.side_effects) &&
        filter.side_effects.length > 0 &&
        !filter.side_effects.includes(d.side_effects)
      )
        continue
      if (Array.isArray(filter.tags) && filter.tags.length > 0) {
        const dTags = new Set(d.tags ?? [])
        if (!filter.tags.some(t => dTags.has(t))) continue
      }
      out.push({
        ...d,
        session_id: entry.sessionId,
        online: entry.client.open,
      })
    }
    return { capabilities: out }
  }

  async invokeCapability(
    req: API.CapabilityInvokeReq,
    callerClient?: Client,
  ): Promise<API.CapabilityInvokeRes> {
    const started = Date.now()
    this.pruneDisconnected()
    const id = typeof req?.id === "string" ? req.id.trim() : ""
    const entry = this.registry.get(id)
    if (!entry?.client.open) {
      return {
        ok: false,
        error: { code: "NOT_FOUND", message: `未找到在线能力: ${id}`, retryable: false },
        duration_ms: Date.now() - started,
      }
    }

    const callerApp = this.getCallerAppName(callerClient)
    const clampedRole = normalizeRole(req.context?.user_role)
    const requiredRole = normalizeRole(entry.descriptor.required_role)
    if (!meetsRequiredRole(clampedRole, requiredRole)) {
      return {
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: `调用能力 ${id} 需要权限 ${requiredRole}（当前: ${clampedRole}）`,
          retryable: false,
        },
        duration_ms: Date.now() - started,
      }
    }

    const timeoutMs = clampNumber(entry.descriptor.timeout_ms, 15_000, 1_000, 120_000)
    const rawDeadline = req.context?.deadline_ms
    let effectiveTimeoutMs = timeoutMs
    if (typeof rawDeadline === "number" && Number.isFinite(rawDeadline) && rawDeadline > 0) {
      if (rawDeadline <= started) {
        return {
          ok: false,
          error: {
            code: "TIMEOUT",
            message: `调用能力 ${id} 的截止时间已过期`,
            retryable: false,
          },
          duration_ms: 0,
        }
      }
      effectiveTimeoutMs = Math.min(timeoutMs, Math.max(1, Math.trunc(rawDeadline - started)))
    }
    const sanitizedContext: API.InvocationContext = {
      trace_id: req.context?.trace_id || ulid(),
      caller_app: callerApp,
      bot_id: req.context?.bot_id || "self",
      scene: req.context?.scene === "group" ? "group" : "user",
      user_id: String(req.context?.user_id ?? ""),
      ...(req.context?.group_id ? { group_id: String(req.context.group_id) } : {}),
      user_role: clampedRole,
      deadline_ms: started + effectiveTimeoutMs,
    }

    try {
      const forwardReq: API.CapabilityInvokeReq = {
        id,
        args: req.args && typeof req.args === "object" ? req.args : {},
        context: sanitizedContext,
      }
      let timeoutTimer: NodeJS.Timeout | undefined
      const rawRes = await Promise.race([
        entry.client.request("capability.invoke", forwardReq) as Promise<unknown>,
        new Promise<never>((_, reject) => {
          timeoutTimer = setTimeout(
            () => reject(new Error("CAPABILITY_TIMEOUT")),
            effectiveTimeoutMs,
          )
          timeoutTimer.unref?.()
        }),
      ]).finally(() => {
        if (timeoutTimer) clearTimeout(timeoutTimer)
      })
      if (rawRes && typeof rawRes === "object" && "ok" in (rawRes as Record<string, unknown>)) {
        const rec = rawRes as Record<string, unknown>
        if (rec.ok === false) {
          const rawErr = rec.error
          const normalizedErr: NonNullable<API.CapabilityInvokeRes["error"]> =
            rawErr &&
            typeof rawErr === "object" &&
            typeof (rawErr as { code?: unknown }).code === "string" &&
            typeof (rawErr as { message?: unknown }).message === "string"
              ? {
                  code: (rawErr as { code: string }).code,
                  message: (rawErr as { message: string }).message,
                  ...(typeof (rawErr as { retryable?: unknown }).retryable === "boolean"
                    ? { retryable: (rawErr as { retryable: boolean }).retryable }
                    : {}),
                }
              : {
                  code: "EXECUTION_ERROR",
                  message: typeof rawErr === "string" ? rawErr : "能力执行失败",
                  retryable: false,
                }
          return {
            ok: false,
            error: normalizedErr,
            duration_ms: Date.now() - started,
          }
        }
        const typed = rawRes as API.CapabilityInvokeRes
        return {
          ...typed,
          ok: Boolean(typed.ok),
          duration_ms: Date.now() - started,
        }
      }
      return {
        ok: true,
        result: rawRes,
        duration_ms: Date.now() - started,
      }
    } catch (err: any) {
      const isTimeout = err?.message === "CAPABILITY_TIMEOUT"
      return {
        ok: false,
        error: {
          code: isTimeout ? "TIMEOUT" : "INVOKE_ERROR",
          message: String(err?.message ?? err),
          retryable: isTimeout,
        },
        duration_ms: Date.now() - started,
      }
    }
  }

  private resolveTargetClient(
    req: API.SandboxCaptureReq,
    callerClient?: Client,
  ): Client | undefined {
    this.pruneDisconnected()
    const candidates: Client[] = []
    for (const c of this.eventHandle.philia.clients) {
      if (c.open && c !== callerClient) candidates.push(c)
    }

    const targetSid = req.target_session_id?.trim()
    if (targetSid) {
      const bySid = this.sessionReverse.get(targetSid)
      if (bySid?.open && bySid !== callerClient && this.eventHandle.philia.clients.has(bySid)) {
        return bySid
      }
      for (const c of candidates) {
        if (this.getSessionId(c) === targetSid) return c
      }
      const byRemoteId = candidates.filter(c => c.meta?.remote?.id === targetSid)
      if (byRemoteId.length === 1) return byRemoteId[0]
    }

    const targetName = req.target_app_name?.trim().toLowerCase()
    if (targetName) {
      let prefixMatch: Client | undefined
      for (const c of candidates) {
        const remoteName = (c.meta?.remote?.name ?? "").toLowerCase()
        const remoteId = (c.meta?.remote?.id ?? "").toLowerCase()
        const sid = this.getSessionId(c).toLowerCase()
        if (remoteName === targetName || remoteId === targetName || sid === targetName) {
          return c
        }
        if (!prefixMatch && remoteName.startsWith(targetName)) {
          prefixMatch = c
        }
      }
      if (prefixMatch) return prefixMatch
    }
    return undefined
  }

  async sandboxCapture(
    req: API.SandboxCaptureReq,
    callerClient?: Client,
  ): Promise<API.SandboxCaptureRes> {
    const started = Date.now()
    const captureId =
      req?.capture_id && CAPTURE_ID_RE.test(req.capture_id) ? req.capture_id : `vcap:${ulid()}`

    const targetClient = this.resolveTargetClient(req, callerClient)
    if (!targetClient) {
      return {
        capture_id: captureId,
        status: "no_target",
        replies: [],
        interim_suppressed: 0,
        blocked_apis: [],
        tombstone_until_ms: started,
        elapsed_ms: Date.now() - started,
      }
    }

    const scene: "user" | "group" = req.event?.scene === "group" ? "group" : "user"
    const targetId =
      scene === "group"
        ? String(req.event?.group?.id ?? req.context?.group_id ?? "")
        : String(req.event?.user?.id ?? req.context?.user_id ?? "")
    if (!targetId) {
      return {
        capture_id: captureId,
        status: "error",
        replies: [],
        interim_suppressed: 0,
        blocked_apis: [],
        tombstone_until_ms: started,
        elapsed_ms: Date.now() - started,
      }
    }

    const key = this.captureKey(targetClient, scene, targetId)
    const existing = this.activeCaptures.get(key)
    if (existing && !existing.settled) {
      return {
        capture_id: captureId,
        status: "cancelled",
        replies: [],
        interim_suppressed: 0,
        blocked_apis: [
          {
            method: "sandbox.capture",
            reason: "concurrent_capture_busy_for_target",
            ts_ms: Date.now(),
          },
        ],
        tombstone_until_ms: existing.tombstoneUntilMs,
        elapsed_ms: Date.now() - started,
      }
    }

    const maxTotalMs = clampNumber(req.timing?.max_total_ms, 45_000, 200, 120_000)
    const initialWaitMs = Math.min(
      clampNumber(req.timing?.initial_wait_ms, 8_000, 100, 30_000),
      maxTotalMs,
    )
    const idleSettleMs = clampNumber(req.timing?.idle_settle_ms, 2_500, 50, 10_000)
    const tombstoneMs = clampNumber(req.timing?.tombstone_ms, 15_000, 0, 60_000)
    const maxItems = clampNumber(req.filter?.max_items, 16, 1, 64)
    const allowForward = req.filter?.allow_forward !== false
    const matchers = compileInterimMatchers(req.filter?.interim_patterns)

    const rawUser = req.event?.user
    const eventRole = normalizeRole((rawUser as { role?: string } | undefined)?.role)
    const clampedRole = clampCapabilityRole(req.context?.user_role, eventRole)
    const clampedUser = {
      ...rawUser,
      id: String(rawUser?.id ?? req.context?.user_id ?? ""),
      name: String(rawUser?.name ?? rawUser?.id ?? req.context?.user_id ?? ""),
      ...(scene === "group"
        ? {
            card:
              typeof (rawUser as { card?: string } | undefined)?.card === "string"
                ? (rawUser as { card: string }).card
                : String(rawUser?.name ?? ""),
            role: (clampedRole === "master" ? "owner" : clampedRole) as Contact.GroupMember["role"],
          }
        : {}),
    }

    const normalizedMessage = normalizeCapturedMessage(
      (req.event?.message ?? []) as Message.Message,
    )
    const syntheticEvent = {
      id: captureId,
      type: "message" as const,
      scene,
      time: Math.floor(Date.now() / 1000),
      user: clampedUser,
      ...(scene === "group"
        ? {
            group: req.event?.group ?? {
              id: targetId,
              name: targetId,
            },
          }
        : {}),
      message: normalizedMessage,
      summary:
        typeof req.event?.summary === "string"
          ? req.event.summary
          : extractPlainText(normalizedMessage),
    } as Event.Message

    return new Promise<API.SandboxCaptureRes>(resolve => {
      const session: ActiveCaptureSession = {
        captureId,
        client: targetClient,
        sessionId: this.getSessionId(targetClient),
        scene,
        targetId,
        matchers,
        maxItems,
        allowForward,
        replies: [],
        interimSuppressed: 0,
        blockedApis: [],
        startedAtMs: started,
        idleSettleMs,
        tombstoneMs,
        settled: false,
        tombstoneUntilMs: 0,
        finish: status => {
          if (session.settled) return
          session.settled = true
          if (session.initialTimer) clearTimeout(session.initialTimer)
          if (session.settleTimer) clearTimeout(session.settleTimer)
          if (session.maxTimer) clearTimeout(session.maxTimer)
          const now = Date.now()
          session.tombstoneUntilMs = now + session.tombstoneMs
          if (session.tombstoneMs > 0) {
            session.tombstoneTimer = setTimeout(() => {
              if (this.activeCaptures.get(key) === session) {
                this.activeCaptures.delete(key)
              }
            }, session.tombstoneMs)
            session.tombstoneTimer.unref?.()
          } else if (this.activeCaptures.get(key) === session) {
            this.activeCaptures.delete(key)
          }
          resolve({
            capture_id: captureId,
            status,
            replies: session.replies,
            interim_suppressed: session.interimSuppressed,
            blocked_apis: session.blockedApis,
            tombstone_until_ms: session.tombstoneUntilMs,
            elapsed_ms: now - started,
          })
        },
      }

      if (existing?.tombstoneTimer) clearTimeout(existing.tombstoneTimer)
      this.activeCaptures.set(key, session)

      session.initialTimer = setTimeout(() => session.finish("timed_out"), initialWaitMs)
      session.initialTimer.unref?.()
      session.maxTimer = setTimeout(() => {
        const hasReal = session.replies.some(r => !r.interim)
        session.finish(hasReal ? "completed" : "timed_out")
      }, maxTotalMs)
      session.maxTimer.unref?.()

      const delivered = this.eventHandle.dispatchSynthetic(targetClient, syntheticEvent)
      if (delivered === 0) {
        session.tombstoneMs = 0
        session.finish("no_target")
      }
    })
  }
}
