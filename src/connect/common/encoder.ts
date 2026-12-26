import crypto from "node:crypto"
import v8 from "node:v8"
import zlib from "node:zlib"
import * as msgpack from "msgpackr"
import { findArrays, makeError, toJSON } from "#util"

export interface IEncoder<T> {
  encode(data: T): Buffer
  decode(data: Buffer): T
}

export const encoder = new Map<string, IEncoder<any>>()

encoder.set("MsgPack", { encode: msgpack.pack, decode: msgpack.unpack })

encoder.set("V8Serializer", {
  encode(data) {
    try {
      return v8.serialize(data)
    } catch {
      return v8.serialize(JSON.parse(toJSON(data)))
    }
  },
  decode: v8.deserialize,
})

encoder.set("JSON", {
  encode(data) {
    const encoded = JSON.stringify(data)
    if (encoded === undefined) throw TypeError("无法编码为 JSON")
    return Buffer.from(encoded)
  },
  decode: JSON.parse as (data: string | Buffer) => any,
})

export const verify = new Map<string, IEncoder<Buffer>>()

verify.set("None", {} as IEncoder<Buffer>)

verify.set("CRC32", {
  encode(data) {
    const head = Buffer.allocUnsafe(4)
    head.writeUint32BE(zlib.crc32(data))
    return Buffer.concat([head, data])
  },
  decode(data) {
    const hash = data.readUint32BE()
    data = data.subarray(4)
    const now = zlib.crc32(data)
    if (now !== hash) throw makeError("数据校验失败", { now, hash, data })
    return data
  },
})

export const cryptoHash = (algo: string, length: number): IEncoder<Buffer> => ({
  encode(data) {
    const head = crypto.createHash(algo).update(data).digest()
    return Buffer.concat([head, data])
  },
  decode(data) {
    const hash = data.subarray(0, length)
    data = data.subarray(length)
    const now = crypto.createHash(algo).update(data).digest()
    if (!hash.equals(now)) throw makeError("数据校验失败", { now, hash, data })
    return data
  },
})

verify.set("MD5", cryptoHash("md5", 16))
verify.set("SHA256", cryptoHash("sha256", 32))
verify.set("SHA3-512", cryptoHash("sha3-512", 64))

export const compress = new Map<string, IEncoder<Buffer>>()

compress.set("ZSTD", { encode: zlib.zstdCompressSync, decode: zlib.zstdDecompressSync })
compress.set("GZIP", { encode: zlib.gzipSync, decode: zlib.gunzipSync })

interface Encoders {
  encode: string[]
  verify: string[]
  compress?: string[]
}

export class Encoder {
  encoder: IEncoder<any>
  verify: IEncoder<Buffer>
  compress?: IEncoder<Buffer>
  encode: (data: any) => Buffer
  decode: (data: Buffer) => any

  constructor()
  constructor(local: Encoders, remote: Encoders)
  constructor(local?: Encoders, remote?: Encoders) {
    if (!local || !remote) {
      this.encoder = encoder.get("JSON")!
      this.verify = verify.get("CRC32")!
      this.encode = (data: any) => this.verify.encode(this.encoder.encode(data))
      this.decode = (data: Buffer) => this.encoder.decode(this.verify.decode(data))
      return
    }

    let encName = findArrays(local.encode, remote.encode) as string
    if (!encName) throw makeError("协议编码不支持", { local, remote })
    let decName = findArrays(remote.encode, local.encode) as string
    const encodeImpl = encoder.get(encName)
    const decodeImpl = encoder.get(decName)
    if (!encodeImpl || !decodeImpl) throw makeError("协议编码不支持", { local, remote })
    this.encoder = {
      encode: encodeImpl.encode,
      decode: decodeImpl.decode,
    }

    const useDecoupledCompress = Array.isArray(local.compress) && Array.isArray(remote.compress)
    if (useDecoupledCompress) {
      const compEncName = findArrays(local.compress!, remote.compress!) as string | undefined
      const compDecName = findArrays(remote.compress!, local.compress!) as string | undefined
      const compEncImpl =
        compEncName && compEncName !== "None" ? compress.get(compEncName) : undefined
      const compDecImpl =
        compDecName && compDecName !== "None" ? compress.get(compDecName) : undefined
      if (compEncImpl || compDecImpl) {
        this.compress = {
          encode: compEncImpl?.encode ?? ((b: Buffer) => b),
          decode: compDecImpl?.decode ?? ((b: Buffer) => b),
        }
      }
    }

    const localVerifyList = useDecoupledCompress
      ? local.verify.filter(name => verify.has(name))
      : local.verify
    const remoteVerifyList = useDecoupledCompress
      ? remote.verify.filter(name => verify.has(name))
      : remote.verify
    encName = findArrays(localVerifyList, remoteVerifyList) as string
    if (!encName) throw makeError("协议校验不支持", { local, remote })
    decName = findArrays(remoteVerifyList, localVerifyList) as string
    const verifyEncodeImpl =
      verify.get(encName) ?? (!useDecoupledCompress ? compress.get(encName) : undefined)
    const verifyDecodeImpl =
      verify.get(decName) ?? (!useDecoupledCompress ? compress.get(decName) : undefined)
    if (!verifyEncodeImpl || !verifyDecodeImpl) throw makeError("协议校验不支持", { local, remote })
    this.verify = {
      encode: verifyEncodeImpl.encode,
      decode: verifyDecodeImpl.decode,
    }

    const hasVerifyEnc = this.verify.encode !== undefined
    const hasVerifyDec = this.verify.decode !== undefined
    const compEnc = this.compress?.encode
    const compDec = this.compress?.decode

    this.encode = (data: any) => {
      let buf = this.encoder.encode(data)
      if (compEnc) buf = compEnc(buf)
      if (hasVerifyEnc) buf = this.verify.encode(buf)
      return buf
    }
    this.decode = (data: Buffer) => {
      let buf = hasVerifyDec ? this.verify.decode(data) : data
      if (compDec) buf = compDec(buf)
      return this.encoder.decode(buf)
    }
  }
}
