import { ulid } from "ulid"
import { type as ConnectType } from "#connect/common"
import {
  clampCapabilityRole,
  compileInterimMatchers,
  DESTRUCTIVE_CAPTURE_APIS,
  isInterimReply,
  normalizeEvent,
  normalizeRole,
} from "#protocol/common"
import { normalizeCapturedMessage } from "#protocol/common/capability.js"
import type { API, Contact, Event, Message } from "#protocol/type"
import type { Project } from "./app.js"
import type { BaseContext } from "./context.js"

const CAPTURE_ID_RE = /^vcap:[0-9A-HJKMNP-TV-Z]{26}$/

export async function runAppSandboxCapture(
  project: Project,
  req: API.SandboxCaptureReq,
  fallbackBaseCtx?: BaseContext,
): Promise<API.SandboxCaptureRes> {
  const started = Date.now()
  const captureId =
    req?.capture_id && CAPTURE_ID_RE.test(req.capture_id) ? req.capture_id : `vcap:${ulid()}`
  const baseCtx = fallbackBaseCtx ?? [...project.ctx_map.values()][0]
  if (!baseCtx) {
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
  const matchers = compileInterimMatchers(req.filter?.interim_patterns)
  const maxItems = Math.min(64, Math.max(1, Math.trunc(req.filter?.max_items ?? 16)))
  const allowForward = req.filter?.allow_forward !== false
  const maxTotalMs = Math.min(
    120_000,
    Math.max(100, Math.trunc(req.timing?.max_total_ms ?? 15_000)),
  )

  const replies: API.CapturedReplyItem[] = []
  const blockedApis: API.BlockedApiItem[] = []
  let interimSuppressed = 0
  let closed = false

  const captureApi = new Proxy(Object.create(null), {
    get(_target, prop) {
      if (typeof prop !== "string" || prop === "then") return undefined
      if (prop === "sendMsg") {
        return async (data: API.Req<"sendMsg">): Promise<Message.RSendMsg> => {
          const nowMs = Date.now()
          const synId = `vcap-reply:${ulid()}`
          const receipt: Message.RSendMsg = { id: synId, time: Math.floor(nowMs / 1000) }
          if (closed) return receipt
          const normalizedSegs = normalizeCapturedMessage(data.data)
          const interim = isInterimReply("sendMsg", normalizedSegs, matchers)
          if (interim) interimSuppressed++
          if (replies.length < maxItems) {
            replies.push({
              kind: "sendMsg",
              scene: data.scene,
              target_id: String(data.id),
              segments: structuredClone(normalizedSegs),
              interim,
              captured_at_ms: nowMs,
              synthetic_message_id: synId,
            })
          }
          return receipt
        }
      }
      if (prop === "sendMultiMsg") {
        return async (data: API.Req<"sendMultiMsg">): Promise<Message.RSendMsg[]> => {
          const nowMs = Date.now()
          const synId = `vcap-reply:${ulid()}`
          const receipt: Message.RSendMsg = { id: synId, time: Math.floor(nowMs / 1000) }
          if (closed) return [receipt]
          if (!allowForward) {
            blockedApis.push({
              method: "sendMultiMsg",
              reason: "forward_disabled_by_capture_filter",
              ts_ms: nowMs,
            })
            throw new ConnectType.CError("PermissionDeniedError", "沙盒捕获禁止合并转发")
          }
          if (replies.length < maxItems) {
            replies.push({
              kind: "sendMultiMsg",
              scene: data.scene,
              target_id: String(data.id),
              segments: structuredClone(data.data),
              interim: false,
              captured_at_ms: nowMs,
              synthetic_message_id: synId,
            })
          }
          return [receipt]
        }
      }
      if (DESTRUCTIVE_CAPTURE_APIS.has(prop)) {
        return async () => {
          blockedApis.push({
            method: prop,
            reason: "blocked_during_sandbox_capture",
            ts_ms: Date.now(),
          })
          throw new ConnectType.CError(
            "PermissionDeniedError",
            `沙盒捕获期间禁止调用写操作接口: ${prop}`,
          )
        }
      }
      const passthrough = (baseCtx.api as unknown as Record<string, unknown>)?.[prop]
      if (typeof passthrough === "function") return passthrough.bind(baseCtx.api)
      return async () => ({})
    },
  }) as unknown as BaseContext["api"]

  const captureCtx: BaseContext = {
    client: baseCtx.client,
    self: baseCtx.self,
    logger: baseCtx.logger,
    api: captureApi,
  }

  const eventRole = normalizeRole((req.event?.user as { role?: string } | undefined)?.role)
  const clampedRole = clampCapabilityRole(req.context?.user_role, eventRole)
  const syntheticEvent = normalizeEvent({
    id: captureId,
    type: "message",
    scene,
    time: Math.floor(Date.now() / 1000),
    user: {
      ...req.event.user,
      ...(scene === "group"
        ? {
            role: (clampedRole === "master" ? "owner" : clampedRole) as Contact.GroupMember["role"],
          }
        : {}),
    },
    ...(scene === "group" && req.event.group ? { group: req.event.group } : {}),
    message: Array.isArray(req.event?.message) ? req.event.message : [],
    ...(typeof req.event?.summary === "string" ? { summary: req.event.summary } : {}),
  } as Event.Message)
  delete (syntheticEvent as { seq?: number }).seq

  let timedOut = false
  try {
    await Promise.race([
      project.event.hook(syntheticEvent, captureCtx),
      new Promise<void>(resolve => {
        const t = setTimeout(() => {
          timedOut = true
          resolve()
        }, maxTotalMs)
        t.unref?.()
      }),
    ])
  } finally {
    closed = true
  }

  const now = Date.now()
  return {
    capture_id: captureId,
    status: timedOut && replies.filter(r => !r.interim).length === 0 ? "timed_out" : "completed",
    replies,
    interim_suppressed: interimSuppressed,
    blocked_apis: blockedApis,
    tombstone_until_ms: now,
    elapsed_ms: now - started,
  }
}
