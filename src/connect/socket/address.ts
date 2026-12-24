import os from "node:os"
import Path from "node:path"
import { fileURLToPath } from "node:url"

export function parseTcpAddress(path: string) {
  const match = /^tcp:\/\/(?:\[([^\]]+)\]|([^:/?#[\]]*)):(\d+)$/u.exec(path)
  if (!match) throw TypeError(`无效的 TCP 地址: ${path}`)
  const port = Number(match[3])
  if (port > 65535) throw RangeError(`无效的 TCP 端口: ${match[3]}`)
  return { host: match[1] ?? match[2], port }
}

export function isWindowsPipePath(raw: string) {
  return raw.startsWith("\\\\?\\pipe\\") || raw.startsWith("\\\\.\\pipe\\")
}

export function isWindowsDrivePath(raw: string) {
  return /^[A-Za-z]:[\\/]/.test(raw)
}

function stripLeadingSlashBeforeDrive(raw: string) {
  return /^\/[A-Za-z]:[\\/]/.test(raw) ? raw.slice(1) : raw
}

export function stripFileUri(raw: string): string {
  if (!raw.startsWith("file://")) return raw
  try {
    return stripLeadingSlashBeforeDrive(fileURLToPath(raw))
  } catch {
    return stripLeadingSlashBeforeDrive(raw.slice(7))
  }
}

export function stripLocalSocketScheme(raw: string): {
  path: string
  forceFilesystemUds: boolean
  isExplicitPipe: boolean
  isExplicitAbstract: boolean
} {
  if (isWindowsPipePath(raw)) {
    return {
      path: raw,
      forceFilesystemUds: false,
      isExplicitPipe: true,
      isExplicitAbstract: false,
    }
  }
  if (raw.startsWith("\0")) {
    return {
      path: raw.slice(1),
      forceFilesystemUds: false,
      isExplicitPipe: false,
      isExplicitAbstract: true,
    }
  }
  if (raw.startsWith("unix://")) {
    return {
      path: stripLeadingSlashBeforeDrive(raw.slice(7)),
      forceFilesystemUds: true,
      isExplicitPipe: false,
      isExplicitAbstract: false,
    }
  }
  if (raw.startsWith("file://")) {
    return {
      path: stripFileUri(raw),
      forceFilesystemUds: false,
      isExplicitPipe: false,
      isExplicitAbstract: false,
    }
  }
  return {
    path: raw,
    forceFilesystemUds: false,
    isExplicitPipe: false,
    isExplicitAbstract: false,
  }
}

export function resolveLocalSocketEndpoint(
  rawPath: string,
  platform = os.type(),
  pathImpl: Pick<typeof Path, "resolve"> = Path,
): { target: string; cleanupFile?: string } {
  const { path, forceFilesystemUds, isExplicitPipe, isExplicitAbstract } =
    stripLocalSocketScheme(rawPath)
  if (isExplicitPipe) return { target: path }

  const resolved = pathImpl.resolve(path)
  switch (platform) {
    case "Linux":
      if (forceFilesystemUds && !isExplicitAbstract) {
        return { target: resolved, cleanupFile: resolved }
      }
      return { target: `\0${resolved}` }
    case "Windows_NT":
      return { target: `\\\\?\\pipe\\${resolved}` }
    default:
      return { target: resolved, cleanupFile: resolved }
  }
}
