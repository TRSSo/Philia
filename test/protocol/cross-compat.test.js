import assert from "node:assert/strict"
import fss from "node:fs"
import fs from "node:fs/promises"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import WebSocket, { WebSocketServer } from "ws"
import YAML from "yaml"
import { resolveLocalSocketEndpoint, stripFileUri } from "../../lib/connect/socket/address.js"
import { Server as SocketServer } from "../../lib/connect/socket/index.js"
import { getLogger } from "../../lib/logger/index.js"
import { App as AppPlugin } from "../../lib/plugin/index.js"
import { Project as OneBotAppProject } from "../../lib/project/project/app/OneBotv11.js"
import { Project as MilkyImplProject } from "../../lib/project/project/impl/Milky.js"
import { Project as OneBotImplProject } from "../../lib/project/project/impl/OneBotv11.js"
import * as PhiliaProject from "../../lib/project/project/philia.js"
import { createAPI, normalizeEvent } from "../../lib/protocol/common/index.js"
import { encodeFileID } from "../../lib/protocol/milky/convert/common.js"
import { PhiliaToMilky } from "../../lib/protocol/milky/convert/message.js"
import OicqHandle from "../../lib/protocol/oicq/event/handle.js"
import * as OBAppApi from "../../lib/protocol/onebot/v11/app/api.js"
import * as OBAppEvent from "../../lib/protocol/onebot/v11/app/event.js"
import * as OBImplApi from "../../lib/protocol/onebot/v11/impl/api.js"
import { getProjectDir, isJsonBuffer, toBase64Uri, toBuffer } from "../../lib/util/index.js"

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      srv.close(err => (err ? reject(err) : resolve(port)))
    })
    srv.on("error", reject)
  })
}

test("isJsonBuffer, toBase64Uri, and toBuffer handle Uint8Array, JSON Buffer, and base64 inputs", async () => {
  const raw = Buffer.from("hello-philia", "utf8")
  const jsonBuf = raw.toJSON()

  assert.equal(isJsonBuffer(jsonBuf), true)
  assert.equal(isJsonBuffer({ type: "Buffer", data: "not-array" }), false)
  assert.equal(isJsonBuffer(null), false)

  assert.deepEqual(await toBuffer(new Uint8Array(raw)), raw)
  assert.deepEqual(await toBuffer(jsonBuf), raw)

  const expectedUri = `base64://${raw.toString("base64")}`
  assert.equal(toBase64Uri(raw), expectedUri)
  assert.equal(toBase64Uri(new Uint8Array(raw)), expectedUri)
  assert.equal(toBase64Uri(jsonBuf), expectedUri)
  assert.equal(toBase64Uri(expectedUri), expectedUri)
  assert.equal(toBase64Uri(raw.toString("base64")), expectedUri)
})

test("normalizeEvent bridges philia-rs member metadata, omitted summary, reaction notices, and file notices", () => {
  const rsGroupMsg = normalizeEvent({
    id: "m-rs-1",
    type: "message",
    scene: "group",
    time: 1755404533,
    user: { id: "u1", name: "Alice" },
    group: { id: "g1", name: "RustGroup" },
    member: {
      id: "u1",
      name: "Alice",
      card: "AliceInGroup",
      role: "admin",
      title: "Maintainer",
      mute_time: 0,
    },
    message: [
      { type: "text", data: "/hello " },
      { type: "mention", target: "user", data: { id: "u2", name: "Bob" } },
      { type: "text", data: "world" },
    ],
  })

  assert.equal(rsGroupMsg.user.card, "AliceInGroup")
  assert.equal(rsGroupMsg.user.role, "admin")
  assert.equal(rsGroupMsg.user.title, "Maintainer")
  assert.equal(rsGroupMsg.user.mute_time, 0)
  assert.equal(rsGroupMsg.summary, "/hello world")

  const rsReaction = normalizeEvent({
    id: "n-rs-react",
    type: "notice",
    scene: "group_message_reaction",
    time: 1755404534,
    user: { id: "u1", name: "Alice" },
    group: { id: "g1", name: "RustGroup" },
    member: { id: "u1", name: "Alice", card: "AliceCard" },
    mid: "m-1",
    reaction: "thumbs_up",
    is_add: true,
  })
  assert.equal(rsReaction.data, "thumbs_up")
  assert.equal(rsReaction.user.card, "AliceCard")

  const rsFileNotice = normalizeEvent({
    id: "n-rs-file",
    type: "notice",
    scene: "group_file_upload",
    time: 1755404535,
    user: { id: "u1", name: "Alice" },
    group: { id: "g1", name: "RustGroup" },
    file: { name: "doc.pdf", data: "id", id: "f-123", size: 4096 },
  })
  assert.equal(rsFileNotice.file.type, "file")
})

test("App.Project, OneBotv11 App EventConverter, and OICQ EventHandle normalize cross-RS events and float timestamps", async t => {
  const pluginDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-cross-plugin-"))
  t.after(() => fs.rm(pluginDir, { recursive: true, force: true }))

  globalThis.__crossSeen = { card: "", summary: "" }
  t.after(() => {
    delete globalThis.__crossSeen
  })
  await fs.writeFile(
    path.join(pluginDir, "greet.js"),
    `export const greet = {
  plugin: {
    name: "cross",
    desc: "cross test",
    priority: 0,
    command: [{
      cmd: /^greet$/,
      scene: "group",
      method: async ctx => {
        globalThis.__crossSeen.card = ctx.event.user.card
        globalThis.__crossSeen.summary = ctx.event.summary
      },
    }],
  },
}
`,
    "utf8",
  )

  const appProject = new AppPlugin.Project(
    {
      id: "cross-app",
      name: "CrossApp",
      command: { prefix: "/", split: " " },
      philia: {
        type: "WebSocket",
        role: "Client",
        path: ["ws://127.0.0.1:25998"],
        opts: { reconnect: false },
      },
    },
    pluginDir,
  )
  await appProject.plugin.load()

  const fakeClient = { id: "c1" }
  appProject.ctx_map.set(fakeClient, {
    client: fakeClient,
    api: {},
    self: { id: "bot1", name: "Bot" },
    logger: appProject.logger,
  })

  await appProject.event.handle(
    {
      id: "m1",
      type: "message",
      scene: "group",
      time: 1755404533,
      user: { id: "10001", name: "UserA" },
      group: { id: "20001", name: "GroupA" },
      member: { id: "10001", name: "UserA", card: "MemberCardA", role: "owner" },
      message: [{ type: "text", data: "/greet" }],
    },
    fakeClient,
  )
  assert.equal(globalThis.__crossSeen.card, "MemberCardA")
  assert.equal(globalThis.__crossSeen.summary, "/greet")

  const obConverter = new OBAppEvent.EventConverter("12345")
  const obEvent = obConverter.convert({
    id: "101",
    type: "message",
    scene: "group",
    time: 1755404533.789,
    user: { id: "10001", name: "UserA" },
    group: { id: "20001", name: "GroupA" },
    member: { id: "10001", name: "UserA", card: "MemberCardA", role: "admin" },
    message: [{ type: "text", data: "hi" }],
  })
  assert.equal(obEvent.time, 1755404533)
  assert.equal(obEvent.sender.card, "MemberCardA")
  assert.equal(obEvent.sender.role, "admin")
  assert.equal(obEvent.raw_message, "hi")

  const emitted = []
  const oicqHandle = new OicqHandle({
    uin: 12345,
    logger: appProject.logger,
    pickFriend: id => ({ id }),
    pickGroup: id => ({ id }),
    pickMember: (gid, uid) => ({ gid, uid }),
    em: (name, data) => emitted.push({ name, data }),
  })
  await oicqHandle["message.group"]({
    id: "102",
    type: "message",
    scene: "group",
    time: 1755404533,
    user: { id: "10001", name: "UserA" },
    group: { id: "20001", name: "GroupA" },
    member: { id: "10001", name: "UserA", card: "OicqMemberCard", role: "member" },
    message: [{ type: "text", data: "hello" }],
  })
  assert.equal(emitted[0].data.sender.card, "OicqMemberCard")
})

test("Milky supports object server config, WS Bearer upgrade header, complete FileSegment getFile, and JSON Buffer binary", async t => {
  const milkyPort = await getFreePort()
  const philiaPort = await getFreePort()
  let upgradeAuth = ""
  let upgradeUrl = ""

  const httpServer = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(
      JSON.stringify({
        status: "ok",
        retcode: 0,
        data: { download_url: "https://files.example.com/report.pdf" },
      }),
    )
  })
  const wss = new WebSocketServer({ noServer: true })
  httpServer.on("upgrade", (req, socket, head) => {
    upgradeAuth = req.headers.authorization ?? ""
    upgradeUrl = req.url ?? ""
    wss.handleUpgrade(req, socket, head, ws => {
      wss.emit("connection", ws, req)
    })
  })
  await new Promise(resolve => httpServer.listen(milkyPort, "127.0.0.1", resolve))
  t.after(async () => {
    for (const c of wss.clients) c.terminate()
    wss.close()
    await new Promise(resolve => httpServer.close(resolve))
  })

  const project = new MilkyImplProject({
    id: "milky-cross",
    name: "MilkyCross",
    server: {
      url: `http://127.0.0.1:${milkyPort}/milky`,
      access_token: "milky-token-123",
    },
    philia: {
      type: "WebSocket",
      role: "Server",
      path: philiaPort,
    },
  })
  assert.equal(project.config.server instanceof URL, true)
  assert.equal(project.config.access_token, "milky-token-123")

  const encodedPrivateFileId = encodeFileID(1, "file-abc", 1001)

  await project.start()
  try {
    assert.equal(upgradeAuth, "Bearer milky-token-123")
    assert.equal(upgradeUrl, "/milky/event?access_token=milky-token-123")

    const fileSeg = await project.impl.handle.getFile({ id: encodedPrivateFileId })
    assert.deepEqual(fileSeg, {
      type: "file",
      name: "file-abc",
      data: "url",
      url: "https://files.example.com/report.pdf",
    })

    const rawBytes = Buffer.from("binary-image")
    const conv = new PhiliaToMilky(project.impl, "group", "200", [
      {
        type: "image",
        name: "a.png",
        data: "binary",
        binary: rawBytes.toJSON(),
      },
    ])
    await conv.convert()
    assert.equal(conv.after[0].type, "image")
    assert.equal(conv.after[0].data.uri, `base64://${rawBytes.toString("base64")}`)
  } finally {
    await project.stop()
  }
})

test("OneBotv11 Impl and App enforce access_token Bearer auth and normalize base64/JSON Buffer file APIs", async t => {
  const rawPayload = Buffer.from("pdf-bytes")
  let downloadedBase64 = ""
  let uploadedFilePath = ""
  const implApi = new OBImplApi.APIConverter({
    api: {
      download_file: async params => {
        downloadedBase64 = params.base64 ?? ""
        return { file: "/tmp/cached.pdf" }
      },
      upload_private_file: async params => {
        uploadedFilePath = params.file
      },
    },
  })

  await implApi._sendFile({
    scene: "user",
    id: "10001",
    data: {
      type: "file",
      name: "test.pdf",
      data: "binary",
      binary: rawPayload.toJSON(),
    },
  })
  assert.equal(downloadedBase64, rawPayload.toString("base64"))
  assert.equal(uploadedFilePath, "/tmp/cached.pdf")

  const appApi = new OBAppApi.APIConverter({
    api: {
      getFile: async ({ id }) =>
        id === "b64"
          ? {
              type: "file",
              name: "a.bin",
              data: "binary",
              binary: `base64://${rawPayload.toString("base64")}`,
            }
          : { type: "file", name: "b.bin", data: "binary", binary: rawPayload.toJSON() },
    },
  })
  const resB64 = await appApi.get_file({ file_id: "b64" })
  assert.equal(resB64.base64, rawPayload.toString("base64"))
  const resBin = await appApi.get_file({ file_id: "bin" })
  assert.equal(resBin.base64, rawPayload.toString("base64"))

  const obRevPort = await getFreePort()
  const philiaPort = await getFreePort()
  const obImpl = new OneBotImplProject({
    id: "ob-auth",
    name: "OBAuth",
    server: {
      type: "ws-reverse",
      path: obRevPort,
      access_token: "ob-secret-token",
    },
    philia: {
      type: "WebSocket",
      role: "Server",
      path: philiaPort,
    },
  })
  await obImpl.start()
  t.after(() => obImpl.stop())

  await assert.rejects(
    new Promise((resolve, reject) => {
      const badWs = new WebSocket(`ws://127.0.0.1:${obRevPort}`)
      badWs.once("open", () => {
        badWs.close()
        resolve()
      })
      badWs.once("unexpected-response", (_req, res) => {
        res.resume()
        reject(Error(`HTTP ${res.statusCode}`))
      })
      badWs.once("error", reject)
    }),
    /HTTP 401/,
  )

  await new Promise((resolve, reject) => {
    const goodWs = new WebSocket(`ws://127.0.0.1:${obRevPort}`, {
      headers: { Authorization: "Bearer ob-secret-token" },
    })
    goodWs.once("open", () => {
      goodWs.close()
      resolve()
    })
    goodWs.once("error", reject)
  })

  const obApp = new OneBotAppProject({
    id: "ob-app-auth",
    name: "OBAppAuth",
    server: {
      type: "ws",
      path: await getFreePort(),
      access_token: "app-secret",
    },
    philia: {
      type: "WebSocket",
      role: "Client",
      path: [`ws://127.0.0.1:${philiaPort}`],
      opts: { reconnect: false },
    },
  })
  assert.equal(obApp.config.server.access_token, "app-secret")
})

test("Philia.Project supports custom philia.name, relative ../ Socket paths, and explicit unix:// filesystem UDS RPC", async t => {
  const implRoot = getProjectDir("Impl")
  const implExisted = fss.existsSync(implRoot)
  const projectRoot = getProjectDir()
  const projectExisted = fss.existsSync(projectRoot)
  const entryName = `custom-sock-${process.pid}-${Date.now()}`
  const customImplDir = path.join(implRoot, entryName)
  await fs.mkdir(customImplDir, { recursive: true })
  t.after(async () => {
    await fs.rm(customImplDir, { recursive: true, force: true })
    if (!implExisted) await fs.rm(implRoot, { recursive: true, force: true })
    if (!projectExisted) await fs.rm(projectRoot, { recursive: true, force: true })
  })

  await fs.writeFile(
    path.join(customImplDir, "config.yml"),
    YAML.stringify({
      id: "impl-custom",
      name: "Milky",
      philia: {
        name: "CustomImplName",
        type: "Socket",
        role: "Server",
        path: "unix://CustomSock",
      },
    }),
  )

  const discovered = await PhiliaProject.Project.getClientProject("Impl")
  assert.ok(discovered.some(([p, n]) => p === path.join("Impl", entryName) && n === entryName))
  assert.equal(
    PhiliaProject.Project.resolveSocketClientPath(path.join("Impl", entryName)),
    `unix://${path.join(customImplDir, "CustomSock")}`,
  )
  assert.equal(
    PhiliaProject.Project.resolveSocketClientPath("file:///tmp/philia.sock"),
    "/tmp/philia.sock",
  )
  assert.equal(
    PhiliaProject.Project.resolveSocketClientPath("../../Impl/NapCat/Philia"),
    "../../Impl/NapCat/Philia",
  )

  const defaultNamed = new PhiliaProject.Project({
    type: "WebSocket",
    role: "Server",
    path: 25997,
  })
  assert.equal(defaultNamed.config.name, "Philia")

  const customNamed = new PhiliaProject.Project({
    name: "TemplateApp",
    type: "WebSocket",
    role: "Client",
    path: ["ws://127.0.0.1:25997"],
  })
  assert.equal(customNamed.config.name, "TemplateApp")

  if (process.platform !== "win32") {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "philia-unix-uds-"))
    t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))
    const sockFile = path.join(tmpDir, "fs.sock")
    const server = new PhiliaProject.Project(
      {
        name: "FsUdsServer",
        type: "Socket",
        role: "Server",
        path: `unix://${sockFile}`,
      },
      { ping: ({ x }) => `pong:${x}` },
    )
    const client = new PhiliaProject.Project({
      name: "FsUdsClient",
      type: "Socket",
      role: "Client",
      path: [`unix://${sockFile}`],
      opts: { reconnect: false },
    })

    await server.start()
    try {
      assert.equal(fss.lstatSync(sockFile).isSocket(), true)
      await client.start()
      try {
        const [cli] = [...client.clients]
        const api = createAPI(cli)
        assert.equal(await api.ping({ x: 42 }), "pong:42")
      } finally {
        await client.stop()
      }
    } finally {
      await server.stop()
    }
  }
})

test("resolveLocalSocketEndpoint and stripFileUri handle Windows Named Pipes, drive URIs, Linux abstract/unix, and Darwin UDS", async t => {
  assert.equal(
    stripFileUri("file:///C:/Users/Alice%20Smith/Project/Impl/NapCat/Philia"),
    process.platform === "win32"
      ? "C:\\Users\\Alice Smith\\Project\\Impl\\NapCat\\Philia"
      : "C:/Users/Alice Smith/Project/Impl/NapCat/Philia",
  )

  assert.deepEqual(
    resolveLocalSocketEndpoint("\\\\?\\pipe\\PhiliaCustom", "Windows_NT", path.win32),
    { target: "\\\\?\\pipe\\PhiliaCustom" },
  )
  assert.deepEqual(
    resolveLocalSocketEndpoint("\\\\.\\pipe\\PhiliaDot", "Windows_NT", path.win32),
    { target: "\\\\.\\pipe\\PhiliaDot" },
  )
  assert.deepEqual(
    resolveLocalSocketEndpoint("file:///C:/Bot/Project/Impl/NapCat/Philia", "Windows_NT", path.win32),
    { target: "\\\\?\\pipe\\C:\\Bot\\Project\\Impl\\NapCat\\Philia" },
  )
  assert.deepEqual(
    resolveLocalSocketEndpoint("\\\\server\\share\\Bot\\Philia", "Windows_NT", path.win32),
    { target: "\\\\?\\pipe\\\\\\server\\share\\Bot\\Philia" },
  )

  assert.deepEqual(
    resolveLocalSocketEndpoint("/tmp/bot/Philia", "Linux", path.posix),
    { target: "\0/tmp/bot/Philia" },
  )
  assert.deepEqual(
    resolveLocalSocketEndpoint("\0/tmp/bot/ExplicitAbstract", "Linux", path.posix),
    { target: "\0/tmp/bot/ExplicitAbstract" },
  )
  assert.deepEqual(
    resolveLocalSocketEndpoint("unix:///tmp/bot/fs.sock", "Linux", path.posix),
    { target: "/tmp/bot/fs.sock", cleanupFile: "/tmp/bot/fs.sock" },
  )
  assert.deepEqual(
    resolveLocalSocketEndpoint("/Users/alice/bot/Manager", "Darwin", path.posix),
    { target: "/Users/alice/bot/Manager", cleanupFile: "/Users/alice/bot/Manager" },
  )

  if (process.platform !== "win32") {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "philia-uds-nested-"))
    t.after(() => fs.rm(tmpBase, { recursive: true, force: true }))
    const nestedSock = path.join(tmpBase, "nested", "dir", "mgr.sock")
    const srv1 = new SocketServer(getLogger("UdsNested1"), { ping: () => "ok" })
    await srv1.listen(`unix://${nestedSock}`)
    assert.equal(fss.lstatSync(nestedSock).isSocket(), true)
    await srv1.close()
  }
})

test("normalizeEvent handles omitted group member, empty user.card, string time, and reaction object defaults", () => {
  const noMemberGroup = normalizeEvent({
    id: "m-no-member",
    type: "message",
    scene: "group",
    time: "1755404599",
    user: { id: "u9", name: "NoMemberUser" },
    group: { id: "g9", name: "GroupNine" },
    message: [{ type: "text", data: "hi" }],
  })
  assert.equal(noMemberGroup.time, 1755404599)
  assert.equal(noMemberGroup.user.card, "")

  const emptyCardOverridden = normalizeEvent({
    id: "m-empty-card",
    type: "message",
    scene: "group",
    time: 1755404600,
    user: { id: "u9", name: "NoMemberUser", card: "" },
    group: { id: "g9", name: "GroupNine" },
    member: { id: "u9", name: "NoMemberUser", card: "ActualCard" },
    message: [{ type: "text", data: "hi" }],
  })
  assert.equal(emptyCardOverridden.user.card, "ActualCard")

  const rsReactionObj = normalizeEvent({
    id: "n-react-obj",
    type: "notice",
    scene: "group_message_reaction",
    time: 1755404601,
    user: { id: "u9", name: "Alice" },
    group: { id: "g9", name: "GroupNine" },
    mid: "msg-77",
    reaction: { id: "76", type: "" },
    is_add: true,
  })
  assert.equal(rsReactionObj.message_id, "msg-77")
  assert.deepEqual(rsReactionObj.data, { id: "76", type: "face" })
})

test("OneBotv11 top-level access_token, host:port ws-reverse, and forward ws upgrade headers interoperate", async () => {
  const obPort = await getFreePort()
  const philiaImplPort = await getFreePort()
  const philiaAppPort = await getFreePort()

  const milky = new MilkyImplProject({
    id: "milky-top-token",
    name: "MilkyTopToken",
    access_token: "top-milky-secret",
    server: { url: "http://127.0.0.1:25999", access_token: "" },
    philia: { type: "WebSocket", role: "Server", path: await getFreePort() },
  })
  assert.equal(milky.config.access_token, "top-milky-secret")

  const obImpl = new OneBotImplProject({
    id: "ob-top-impl",
    name: "OBTopImpl",
    access_token: "shared-top-token",
    server: {
      type: "ws-reverse",
      path: `127.0.0.1:${obPort}`,
    },
    philia: {
      type: "WebSocket",
      role: "Server",
      path: philiaImplPort,
    },
  })
  assert.equal(obImpl.config.server.access_token, "shared-top-token")

  const mockBackend = new PhiliaProject.Project(
    {
      name: "Philia",
      type: "WebSocket",
      role: "Server",
      path: philiaAppPort,
    },
    {
      getSelfInfo: () => ({ id: "10086", name: "ForwardAppBot" }),
      getVersion: () => ({
        impl: { name: "Mock", version: "1.0.0" },
        protocol: { name: "Philia", version: "1.0" },
      }),
      receiveEvent: ({ event }) => (Array.isArray(event) ? event : [event]),
    },
  )

  const obApp = new OneBotAppProject({
    id: "ob-top-app",
    name: "OBTopApp",
    access_token: "shared-top-token",
    server: {
      type: "ws-reverse",
      path: `ws://127.0.0.1:${obPort}`,
    },
    philia: {
      type: "WebSocket",
      role: "Client",
      path: [`ws://127.0.0.1:${philiaAppPort}`],
      opts: { reconnect: false },
    },
  })
  assert.equal(obApp.config.server.access_token, "shared-top-token")

  await obImpl.start()
  await mockBackend.start()
  try {
    await obApp.start()
    try {
      await new Promise(r => setTimeout(r, 60))
      assert.equal(obImpl.server.wss.options.host, "127.0.0.1")
      assert.equal(obImpl.server.wss.options.port, obPort)
      assert.equal(obImpl.server.clients.has("10086"), true)
    } finally {
      await obApp.stop()
    }
  } finally {
    await mockBackend.stop()
    await obImpl.stop()
  }
})
