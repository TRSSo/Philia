import { ulid } from "ulid"
import type { Client, type } from "#connect/common"
import type Manager from "./manager.js"
import type { NoticeItem, NoticeKind, NoticePayload, NoticePriority, NoticeState } from "./type.js"

type HandleFn<T> = type.Handle<T, void | string>

export interface PublishNoticeOptions {
  id?: string
  name: string
  desc: string
  input?: boolean
  kind?: NoticeKind
  payload?: NoticePayload
  priority?: NoticePriority
  expiresAt?: number
  maxAttempts?: number
  retryOnError?: boolean
  sensitive?: boolean
  dismissible?: boolean
  handle?: HandleFn<any>
}

interface InternalNoticeRecord extends Omit<NoticeItem, "id"> {
  retryOnError?: boolean
  handle?: HandleFn<any>
  expiryTimer?: NodeJS.Timeout
}

export default class NoticeManager {
  notice_map = new Map<string, InternalNoticeRecord>()
  constructor(public manager: Manager) {}

  private broadcast(method: string, payload?: unknown) {
    for (const i of this.manager.philia.clients) {
      ;(payload === undefined ? i.request(method) : i.request(method, payload)).catch(() => {})
    }
  }

  private toPublicItem(id: string, rec: InternalNoticeRecord): NoticeItem {
    const { handle: _h, expiryTimer: _t, retryOnError: _r, ...rest } = rec
    return { id, ...rest }
  }

  /**
   * 发布标准通知（100% 兼容旧版签名与返回值）
   */
  set(name: string, desc: string, handle?: HandleFn<void>, input?: false): typeof this.notice_map
  set(name: string, desc: string, handle: HandleFn<string>, input: true): typeof this.notice_map
  set(
    name: string,
    desc: string,
    handle?: HandleFn<void> | HandleFn<string>,
    input = false,
  ): typeof this.notice_map {
    this.publish({ name, desc, input, handle })
    return this.notice_map
  }

  /**
   * 发布富交互通知（Notice v2：支持二维码、滑块验证码、下拉选项、Schema 表单、重试次数与过期时间），返回通知 ID
   */
  publish(opts: PublishNoticeOptions): string {
    const id = opts.id ?? ulid()
    const now = Date.now()
    const input = opts.input ?? (opts.kind !== undefined && opts.kind !== "info")
    const kind: NoticeKind = opts.kind ?? (input ? "text" : "info")
    const maxAttempts = opts.maxAttempts ?? (opts.retryOnError ? 3 : 1)
    const rec: InternalNoticeRecord = {
      name: opts.name,
      desc: opts.desc,
      input,
      v: 2,
      kind,
      ...(opts.payload ? { payload: opts.payload } : {}),
      priority: opts.priority ?? "normal",
      state: "pending",
      revision: 1,
      createdAt: now,
      updatedAt: now,
      ...(opts.expiresAt ? { expiresAt: opts.expiresAt } : {}),
      attempt: 0,
      maxAttempts,
      retryOnError: opts.retryOnError ?? maxAttempts > 1,
      ...(opts.sensitive !== undefined ? { sensitive: opts.sensitive } : {}),
      dismissible: opts.dismissible ?? !input,
      handle: opts.handle,
    }

    if (opts.expiresAt && opts.expiresAt > now) {
      const timer = setTimeout(() => {
        const cur = this.notice_map.get(id)
        if (!cur) return
        this.notice_map.delete(id)
        this.broadcast("resolveNotice", { id, state: "expired" as NoticeState })
      }, opts.expiresAt - now)
      timer.unref?.()
      rec.expiryTimer = timer
    }

    this.notice_map.set(id, rec)
    this.broadcast("newNotice")
    return id
  }

  /** 更新已有通知（如二维码状态变化） */
  update(
    id: string,
    patch: Partial<Pick<NoticeItem, "desc" | "payload" | "expiresAt" | "priority">>,
  ): boolean {
    const rec = this.notice_map.get(id)
    if (!rec) return false
    Object.assign(rec, patch)
    rec.revision = (rec.revision ?? 1) + 1
    rec.updatedAt = Date.now()
    this.broadcast("updateNotice", this.toPublicItem(id, rec))
    return true
  }

  /** 主动取消/关闭一条通知 */
  cancel(id: string, message?: string): boolean {
    const rec = this.notice_map.get(id)
    if (!rec) return false
    if (rec.expiryTimer) clearTimeout(rec.expiryTimer)
    this.notice_map.delete(id)
    this.broadcast("resolveNotice", { id, state: "cancelled" as NoticeState, message })
    return true
  }

  /** 查询待处理通知数量 */
  count() {
    return this.notice_map.size
  }

  /** 列出所有待处理通知 */
  list(): NoticeItem[] {
    const ret: NoticeItem[] = []
    for (const [id, rec] of this.notice_map) {
      ret.push(this.toPublicItem(id, rec))
    }
    return ret
  }

  /** 处理通知（支持乐观并发 revision、取消操作、以及校验失败保留重试） */
  handle(
    {
      id,
      data,
      revision,
      action = "submit",
    }: { id: string; data?: string; revision?: number; action?: "submit" | "cancel" },
    client: Client,
  ) {
    const notice = this.notice_map.get(id)
    if (!notice) throw Error(`通知不存在: ${id}`)
    if (notice.state === "submitting") throw Error(`通知正在处理中: ${id}`)
    if (revision !== undefined && notice.revision !== undefined && revision !== notice.revision) {
      throw Error(`通知状态已过期 (expected revision ${notice.revision}, got ${revision})`)
    }
    if (notice.expiresAt && Date.now() >= notice.expiresAt) {
      if (notice.expiryTimer) clearTimeout(notice.expiryTimer)
      this.notice_map.delete(id)
      this.broadcast("resolveNotice", { id, state: "expired" as NoticeState })
      throw Error(`通知已过期: ${id}`)
    }

    if (action === "cancel") {
      if (notice.dismissible === false) throw Error(`该通知不允许跳过或取消: ${id}`)
      this.cancel(id)
      return
    }

    const canRetry = Boolean(
      notice.retryOnError && (notice.attempt ?? 0) + 1 < (notice.maxAttempts ?? 1),
    )

    if (!notice.handle) {
      if (notice.expiryTimer) clearTimeout(notice.expiryTimer)
      this.notice_map.delete(id)
      this.broadcast("resolveNotice", { id, state: "resolved" as NoticeState })
      return undefined
    }

    notice.state = "submitting"
    notice.attempt = (notice.attempt ?? 0) + 1
    notice.updatedAt = Date.now()

    const finalizeSuccess = (res: void | string) => {
      if (notice.expiryTimer) clearTimeout(notice.expiryTimer)
      this.notice_map.delete(id)
      this.broadcast("resolveNotice", { id, state: "resolved" as NoticeState, message: res })
      return res
    }

    const finalizeError = (err: unknown) => {
      if (canRetry && this.notice_map.has(id)) {
        notice.state = "retryable_error"
        notice.lastError = (err as Error)?.message ?? String(err)
        notice.revision = (notice.revision ?? 1) + 1
        notice.updatedAt = Date.now()
        this.broadcast("updateNotice", this.toPublicItem(id, notice))
      } else {
        if (notice.expiryTimer) clearTimeout(notice.expiryTimer)
        this.notice_map.delete(id)
        this.broadcast("resolveNotice", {
          id,
          state: "cancelled" as NoticeState,
          message: (err as Error)?.message ?? String(err),
        })
      }
      throw err
    }

    try {
      const out = notice.handle(data as never, client)
      if (out && typeof (out as Promise<void | string>).then === "function") {
        return (out as Promise<void | string>).then(finalizeSuccess, finalizeError)
      }
      return finalizeSuccess(out as void | string)
    } catch (err) {
      return finalizeError(err)
    }
  }
}
