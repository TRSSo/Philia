import type Client from "./client.js"

export interface MetaAuth {
  scheme: "hmac-sha256" | "bearer"
  nonce?: string
  proof: string
}

export interface MetaInfo {
  id: string
  name: string
  version: number
  encode: string[]
  verify: string[]
  compress?: string[]
  boot_id?: string
  auth?: MetaAuth
}

export interface Meta {
  local: MetaInfo
  remote?: MetaInfo
}

export interface Options {
  meta?: Partial<MetaInfo>
  timeout?: {
    send?: number
    wait?: number
    idle?: number
    retry?: number
  }
  path?: string
  compress?: boolean
  access_token?: string
  maxConcurrent?: number
  maxFrameBytes?: number
  maxHandshakeBytes?: number
  reconnect?: number | boolean
  connected_fn?(client: Client): void
  closed_fn?(client: Client): void
  frame_observer?: FrameObserver
}

export interface ServerOptions extends Options {
  limit?: number
  maxHandshaking?: number
}

export const enum ESocketStatus {
  New,
  dle,
  Send,
  Close,
}
export const enum EStatus {
  Request,
  Response,
  Async,
  Error,
}
export interface Base<T extends EStatus> {
  id: string
  code: T
}

export interface Request extends Base<EStatus.Request> {
  name: string
  data?: unknown
}
export interface Response extends Base<EStatus.Response> {
  data?: unknown
}
export interface Async extends Base<EStatus.Async> {
  time?: number
}
export interface Error extends Base<EStatus.Error> {
  data: {
    name: string
    message: string
    error?: string
  }
}
export type Status = Request | Response | Async | Error
export type Reply = Response | Async | Error

export class CError {
  data: Error["data"]
  constructor(name: string, message: string, error?: object) {
    this.data = { name, message, ...error }
  }
}

export interface Cache extends ReturnType<typeof Promise.withResolvers<Response["data"]>> {
  data: Request
  retry: number
  timeout?: NodeJS.Timeout
}

export type HandleDefault = (
  name: Request["name"],
  data: Request["data"],
  client: Client,
) => Response["data"] | Promise<Response["data"]>
export type Handle<T, U> = (data: T, client: Client) => U | Promise<U>
export interface HandleMap {
  [key: Request["name"]]:
    | Handle<Request["data"], Response["data"]>
    | undefined
    | string
    | number
    | boolean
    | object
  default?: HandleDefault
}

export interface FrameObserverEvent {
  client: Client
  direction: "rx" | "tx"
  frame: Status
  sizeBytes: number
}
export type FrameObserver = (event: FrameObserverEvent) => void
