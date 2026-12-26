import fs from "node:fs/promises"
import Path from "node:path"
import { type Client, type } from "#connect/common"
import type * as Philia from "../project/philia.js"
import { SECRET_MASK } from "../schema/index.js"
import type Manager from "./manager.js"
import type {
  DataPlaneConnectionSnapshot,
  DataPlanePeerInfo,
  ProcessMetrics,
  RpcPacketEvent,
} from "./type.js"

const SECRET_KEY_RE =
  /^(?:pass(?:wd|word)?|secret|access_token|refresh_token|token|authorization|cookie|cookies|ticket|sms_code|otp|api_key|apikey|sign_api_token)$/i
const MAX_PREVIEW_CHARS = 4096
const MAX_CORRELATION_ENTRIES = 2048

function summarizeValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return `[Binary ${val.byteLength} bytes]`
  }
  if (typeof val === "string") {
    if ((val.startsWith("base64://") || val.startsWith("data:")) && val.length > 96) {
      return `[DataURI ${val.length} chars]`
    }
    if (val.length > 512) {
      return `${val.slice(0, 512)}…(+${val.length - 512} chars)`
    }
    return val
  }
  if (typeof val !== "object") return val
  if (depth >= 5) return Array.isArray(val) ? `[Array(${val.length})]` : "[Object]"

  if (Array.isArray(val)) {
    const slice = val.slice(0, 20).map(item => summarizeValue(item, depth + 1))
    if (val.length > 20) slice.push(`…(+${val.length - 20} items)`)
    return slice
  }

  const entries = Object.entries(val as Record<string, unknown>)
  const out: Record<string, unknown> = {}
  for (const [k, v] of entries.slice(0, 40)) {
    if (SECRET_KEY_RE.test(k) && v !== undefined && v !== null && v !== "") {
      out[k] = SECRET_MASK
    } else {
      out[k] = summarizeValue(v, depth + 1)
    }
  }
  if (entries.length > 40) out.__truncatedKeys = entries.length - 40
  return out
}

export function formatPacketPreview(payload: unknown): string {
  if (payload === undefined) return ""
  try {
    const json = JSON.stringify(summarizeValue(payload))
    if (!json) return ""
    return json.length > MAX_PREVIEW_CHARS ? `${json.slice(0, MAX_PREVIEW_CHARS)}…` : json
  } catch {
    return '"[Unserializable]"'
  }
}

export function formatPrometheusMetrics(metrics: ProcessMetrics): string {
  const lines = [
    "# HELP philia_uptime_ms Process uptime in milliseconds.",
    "# TYPE philia_uptime_ms gauge",
    `philia_uptime_ms ${metrics.uptimeMs}`,
    "# HELP philia_rss_bytes Resident set size in bytes.",
    "# TYPE philia_rss_bytes gauge",
    `philia_rss_bytes ${metrics.rssBytes}`,
    "# HELP philia_heap_used_bytes Heap used in bytes.",
    "# TYPE philia_heap_used_bytes gauge",
    `philia_heap_used_bytes ${metrics.heapUsedBytes}`,
    "# HELP philia_rx_frames_total Total received RPC frames.",
    "# TYPE philia_rx_frames_total counter",
    `philia_rx_frames_total ${metrics.rxFrames}`,
    "# HELP philia_tx_frames_total Total transmitted RPC frames.",
    "# TYPE philia_tx_frames_total counter",
    `philia_tx_frames_total ${metrics.txFrames}`,
    "# HELP philia_inbound_events_total Total inbound events.",
    "# TYPE philia_inbound_events_total counter",
    `philia_inbound_events_total ${metrics.inboundEvents}`,
    "# HELP philia_api_calls_total Total API calls.",
    "# TYPE philia_api_calls_total counter",
    `philia_api_calls_total ${metrics.apiCalls}`,
    "# HELP philia_active_connections Active RPC connections.",
    "# TYPE philia_active_connections gauge",
    `philia_active_connections ${metrics.activeConnections}`,
  ]
  return `${lines.join("\n")}\n`
}

export default class MetricsManager {
  readonly startedAt = Date.now()
  follows: { handle: string; includeHeartbeat?: boolean; client: Client }[] = []
  private reqCorrelation = new Map<string, { method: string; ts: number }>()
  private attachedPhilia?: Philia.Project
  private readonly boundObserver: type.FrameObserver

  constructor(public manager: Manager) {
    this.boundObserver = this.onDataPlaneFrame.bind(this)
  }

  private getDataPlane(): Philia.Project | undefined {
    const candidate = (this.manager.project as unknown as { philia?: Philia.Project })?.philia
    if (candidate && candidate !== this.manager.philia) return candidate
    return undefined
  }

  listConnections(): DataPlaneConnectionSnapshot {
    const dataPlane = this.getDataPlane()
    if (!dataPlane) {
      return {
        hasDataPlane: false,
        activeCount: 0,
        peers: [],
      }
    }
    const peers: DataPlanePeerInfo[] = []
    let activeCount = 0
    for (const cli of dataPlane.clients ?? []) {
      const open = Boolean(cli.open)
      if (open) activeCount++
      peers.push({
        id: String(cli.meta?.remote?.id ?? ""),
        name: String(cli.meta?.remote?.name ?? "Philia"),
        open,
      })
    }
    return {
      hasDataPlane: true,
      type: dataPlane.config?.type,
      role: dataPlane.config?.role,
      path: dataPlane.config?.path,
      activeCount,
      peers,
    }
  }

  get(): ProcessMetrics {
    const mem = process.memoryUsage()
    const cpu = process.cpuUsage()
    const dataPlane = this.getDataPlane()
    const conn = this.listConnections()
    const counters = dataPlane?.metrics ?? {
      rxFrames: 0,
      txFrames: 0,
      inboundEvents: 0,
      apiCalls: 0,
    }
    return {
      pid: process.pid,
      startedAt: this.startedAt,
      uptimeMs: Math.max(0, Date.now() - this.startedAt),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      cpuUserMicros: cpu.user,
      cpuSystemMicros: cpu.system,
      rxFrames: counters.rxFrames,
      txFrames: counters.txFrames,
      inboundEvents: counters.inboundEvents,
      apiCalls: counters.apiCalls,
      activeConnections: conn.activeCount,
      peers: conn.peers,
    }
  }

  toPrometheus(): string {
    return formatPrometheusMetrics(this.get())
  }

  async saveSnapshot(filePath: string): Promise<void> {
    await fs.mkdir(Path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
    await fs.writeFile(tmp, JSON.stringify(this.get(), null, 2), "utf8")
    await fs.rename(tmp, filePath)
  }

  private syncObserverAttachment() {
    const dataPlane = this.getDataPlane()
    if (this.follows.length > 0 && dataPlane) {
      if (this.attachedPhilia && this.attachedPhilia !== dataPlane) {
        this.attachedPhilia.packetObservers.delete(this.boundObserver)
      }
      dataPlane.packetObservers.add(this.boundObserver)
      this.attachedPhilia = dataPlane
    } else if (this.attachedPhilia) {
      this.attachedPhilia.packetObservers.delete(this.boundObserver)
      this.attachedPhilia = undefined
      this.reqCorrelation.clear()
    }
  }

  private onDataPlaneFrame(ev: type.FrameObserverEvent) {
    if (this.follows.length === 0) return
    const { frame, direction, client, sizeBytes } = ev
    if (frame.code === type.EStatus.Async) return

    const now = Date.now()
    let kind: RpcPacketEvent["kind"]
    let method = "<unknown>"
    let durationMs: number | undefined
    let rawPayload: unknown

    if (frame.code === type.EStatus.Request) {
      kind = "request"
      method = frame.name
      rawPayload = frame.data
      if (this.reqCorrelation.size >= MAX_CORRELATION_ENTRIES) {
        const oldest = this.reqCorrelation.keys().next().value
        if (oldest !== undefined) this.reqCorrelation.delete(oldest)
      }
      this.reqCorrelation.set(`${direction}:${frame.id}`, { method, ts: now })
    } else {
      kind = frame.code === type.EStatus.Error ? "error" : "response"
      rawPayload = frame.data
      const opposite = direction === "rx" ? "tx" : "rx"
      const corrKey = `${opposite}:${frame.id}`
      const matched = this.reqCorrelation.get(corrKey)
      if (matched) {
        this.reqCorrelation.delete(corrKey)
        method = matched.method
        durationMs = Math.max(0, now - matched.ts)
      } else {
        method = "<reply>"
      }
    }

    const isHeartbeat = method === "heartbeat"
    if (isHeartbeat && !this.follows.some(f => f.includeHeartbeat)) return

    const packet: RpcPacketEvent = {
      id: frame.id,
      ts: now,
      peerId: client.meta.remote?.id ?? client.meta.local.id,
      ...(client.meta.remote?.name ? { peerName: client.meta.remote.name } : {}),
      direction,
      kind,
      method,
      ...(durationMs !== undefined ? { durationMs } : {}),
      sizeBytes,
      previewJson: formatPacketPreview(rawPayload),
    }

    for (const sub of this.follows) {
      if (isHeartbeat && !sub.includeHeartbeat) continue
      sub.client.request(sub.handle, packet).catch(() => {})
    }
  }

  follow(data: { handle?: string; includeHeartbeat?: boolean } | undefined, client: Client) {
    const handle = data?.handle || "receivePacket"
    const existing = this.follows.find(i => i.client === client)
    if (existing) {
      existing.handle = handle
      existing.includeHeartbeat = data?.includeHeartbeat
    } else {
      client.event.once("close", this.unfollow.bind(this, client))
      this.follows.push({ handle, includeHeartbeat: data?.includeHeartbeat, client })
    }
    this.syncObserverAttachment()
  }

  unfollow(client: Client) {
    this.follows = this.follows.filter(i => i.client !== client)
    this.syncObserverAttachment()
  }
}
