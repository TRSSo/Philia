import type { Loging } from "#util"
import type * as Philia from "../project/philia.js"

export enum LoggerLevel {
  ALL,
  TRACE,
  DEBUG,
  INFO,
  WARN,
  ERROR,
  FATAL,
  MARK,
  OFF,
}
export type LoggerLevelStr = keyof typeof LoggerLevel
export const LoggerLevelColor = {
  TRACE: "blue" as const,
  DEBUG: "cyan" as const,
  INFO: "green" as const,
  WARN: "yellow" as const,
  ERROR: "red" as const,
  FATAL: "magenta" as const,
  MARK: "grey" as const,
}

/** 日志事件 */
export interface LoggerEvent {
  /** 日志名 */
  name: string
  /** 时间戳（毫秒） */
  time: number
  /** 日志等级 */
  level: LoggerLevel
  /** 日志数据 */
  data: string[]
}

/** 日志设置 */
export interface LoggerConfig {
  /** 日志等级 */
  level?: LoggerLevelStr
  /** 日志格式化参数 */
  inspect?: Parameters<typeof Loging>[1]
}

export interface ManagerConfig {
  logger: LoggerConfig & { max_lines: number }
  /** 进程管理监听端口 */
  philia: Philia.IConfig & { role: "Server" }
}

export type NoticePriority = "low" | "normal" | "urgent"
export type NoticeState =
  "pending" | "submitting" | "retryable_error" | "resolved" | "expired" | "cancelled"

export type NoticeKind = "info" | "text" | "qr" | "captcha" | "select" | "confirm" | "form"

export interface NoticeSelectOption {
  value: string
  label: string
  desc?: string
}

export type NoticePayload =
  | { kind: "info"; level?: "info" | "warn" | "error" }
  | {
      kind: "text"
      placeholder?: string
      pattern?: string
      inputMode?: "text" | "numeric" | "password"
      submitLabel?: string
    }
  | {
      kind: "qr"
      content: string
      imageDataUrl?: string
      statusText?: string
      refreshable?: boolean
    }
  | {
      kind: "captcha"
      url: string
      ticketLabel?: string
      instructions?: string
      allowIframe?: boolean
      submitLabel?: string
    }
  | {
      kind: "select"
      options: NoticeSelectOption[]
      defaultValue?: string
    }
  | {
      kind: "confirm"
      confirmLabel?: string
      cancelLabel?: string
    }
  | {
      kind: "form"
      schema: Record<string, unknown>
      initialValues?: Record<string, unknown>
    }

export interface NoticeItem {
  id: string
  name: string
  desc: string
  input: boolean
  v?: 2
  priority?: NoticePriority
  state?: NoticeState
  revision?: number
  createdAt?: number
  updatedAt?: number
  expiresAt?: number
  attempt?: number
  maxAttempts?: number
  lastError?: string
  sensitive?: boolean
  dismissible?: boolean
  kind?: NoticeKind
  payload?: NoticePayload
}

export interface ProcessMetrics {
  activeConnections?: number
  peers?: DataPlanePeerInfo[]
  pid: number
  startedAt: number
  uptimeMs: number
  rssBytes?: number
  heapUsedBytes?: number
  cpuUserMicros?: number
  cpuSystemMicros?: number
  rxFrames: number
  txFrames: number
  inboundEvents: number
  apiCalls: number
}

export type RpcPacketDirection = "rx" | "tx"
export type RpcPacketKind = "request" | "response" | "error"

export interface RpcPacketEvent {
  id: string
  ts: number
  peerId: string
  peerName?: string
  direction: RpcPacketDirection
  kind: RpcPacketKind
  method: string
  durationMs?: number
  sizeBytes: number
  previewJson: string
}

export interface SubPluginInfo {
  id: string
  name: string
  desc: string
  priority: number
  file?: string
  enabled: boolean
  commands: string[]
  eventCount: number
  middlewareCount: number
  scheduleCount: number
  toolCount?: number
  hotReloadable: boolean
}

export interface DataPlanePeerInfo {
  id: string
  name: string
  open: boolean
}

export interface DataPlaneConnectionSnapshot {
  hasDataPlane: boolean
  type?: string
  role?: string
  path?: string | number | (string | number)[]
  activeCount: number
  peers: DataPlanePeerInfo[]
}
