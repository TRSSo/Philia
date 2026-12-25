import child_process from"node:child_process";import fss from"node:fs";import fs from"node:fs/promises";import Path from"node:path";import readline from"node:readline";import{Type}from"typebox";import YAML from"yaml";import{isWindowsDrivePath,isWindowsPipePath,stripLocalSocketScheme}from"#connect/socket/address.js";import{getProjectDir,getRootDir}from"#util";import{createCommandConfigSchema,createLoggerConfigSchema,createPhiliaRpcSchema,defineConfigSchema,withPhilia}from"../schema/index.js";import{renderCreateWizard}from"../schema/tui.js";import*as Common from"./common.js";import*as Philia from"./philia.js";export const TEMPLATE_MIRRORS={github:`https://github.com/TRSSo`,gitee:`https://gitee.com/TRSSo`,gitlab:`https://gitlab.com/TRSSo`,gitcode:`https://gitcode.com/TRSSo`};const ANSI_ESCAPE_RE=RegExp(`\x1B\\[[0-9;]*m`,`g`),WIN32_CMD_SHIMS=new Set([`pnpm`,`npm`,`npx`,`yarn`,`corepack`,`code`]);function withExe(e,D=process.platform){return D===`win32`&&!/\.(?:exe|cmd|bat)$/i.test(e)?`${e}.exe`:e}export function splitCommandArgs(e){let D=[],O=``,k=null;for(let A=0;A<e.length;A++){let j=e[A];k?j===k?k=null:O+=j:j===`"`||j===`'`?k=j:/\s/.test(j)?O&&=(D.push(O),``):O+=j}return O&&D.push(O),D}export function resolvePlatformCommand(e,D=process.platform){return D===`win32`&&!e.includes(`/`)&&!e.includes(`\\`)&&WIN32_CMD_SHIMS.has(e.toLowerCase())?`${e}.cmd`:e}function stripInlineTomlComment(e){let D=!1,O=!1,k=!1;for(let A=0;A<e.length;A++){let j=e[A];if(k){k=!1;continue}if(O&&j===`\\`){k=!0;continue}if(j===`'`&&!O)D=!D;else if(j===`"`&&!D)O=!O;else if(j===`#`&&!D&&!O)return e.slice(0,A)}return e}function parseTomlString(e){let D=e.trim();if(!(D.length<2)){if(D.startsWith(`"`)&&D.endsWith(`"`))return D.slice(1,-1).replace(/\\"/g,`"`).replace(/\\\\/g,`\\`);if(D.startsWith(`'`)&&D.endsWith(`'`))return D.slice(1,-1)}}function parseTomlStringArray(e){let D=e.trim();if(!D.startsWith(`[`)||!D.endsWith(`]`))return;let O=D.slice(1,-1).trim();if(!O)return[];let k=[],A=``,j=null,M=!1;for(let e of O){if(M){A+=`\\${e}`,M=!1;continue}if(j===`"`&&e===`\\`){M=!0;continue}if(!j&&(e===`"`||e===`'`))j=e,A+=e;else if(j&&e===j)j=null,A+=e;else if(!j&&e===`,`){let e=parseTomlString(A);e!==void 0&&k.push(e),A=``}else A+=e}if(A.trim()){let e=parseTomlString(A);e!==void 0&&k.push(e)}return k}export function parseCargoToml(e){let D={bins:[],metadata:{}},O=``,k,A=()=>{k?.name&&D.bins.push({name:k.name,path:k.path}),k=void 0};for(let j of e.split(/\r?\n/)){let e=stripInlineTomlComment(j).trim();if(!e)continue;if(e.startsWith(`[[`)&&e.endsWith(`]]`)){A(),O=e.slice(2,-2).trim(),O===`bin`&&(k={});continue}if(e.startsWith(`[`)&&e.endsWith(`]`)){A(),O=e.slice(1,-1).trim();continue}let M=e.indexOf(`=`);if(M===-1)continue;let N=e.slice(0,M).trim(),P=e.slice(M+1).trim();if(O===`package`){let e=parseTomlString(P);if(e===void 0)continue;N===`name`?D.packageName=e:N===`version`?D.version=e:N===`description`?D.description=e:N===`default-run`&&(D.defaultRun=e)}else if(O===`bin`&&k){let e=parseTomlString(P);if(e===void 0)continue;N===`name`?k.name=e:N===`path`&&(k.path=e)}else if(O===`package.metadata.philia`){if(N===`args`){let e=parseTomlStringArray(P);e&&(D.metadata.args=e);continue}let e=parseTomlString(P);if(e===void 0)continue;N===`type`||N===`role`||N===`kind`?D.metadata.type=e:N===`runtime`?D.metadata.runtime=e:N===`bin`?D.metadata.bin=e:N===`display_name`?D.metadata.display_name=e:N===`profile`&&(e===`release`||e===`debug`)?D.metadata.profile=e:N===`build`?D.metadata.build=e:(N===`desc`||N===`description`)&&(D.metadata.desc=e)}}return A(),D}function resolveManifestRole(e){return e?.type||e?.role||e?.kind}function resolveManifestDesc(e){return e?.desc||e?.description}export function normalizeKinds(e){let D=e?.trim().toLowerCase();return D===`impl`?[`impl`]:D===`both`||D===`all`||D===`app,impl`||D===`impl,app`?[`app`,`impl`]:[`app`]}async function isRegularFile(e){return!!(await fs.stat(e).catch(()=>null))?.isFile()}async function isExecutableFile(e,D=!1){let k=await fs.stat(e).catch(()=>null);return k?.isFile()?process.platform===`win32`?D||/\.(?:exe|cmd|bat)$/i.test(e):k.mode&73?!0:D:!1}export async function loadPluginManifest(e){for(let D of[`philia.yml`,`philia.yaml`]){let A=Path.join(e,D);if(await isRegularFile(A)){let e=YAML.parse(await fs.readFile(A,`utf8`));if(e&&typeof e==`object`)return e}}let D=Path.join(e,`philia.json`);if(await isRegularFile(D)){let e=JSON.parse(await fs.readFile(D,`utf8`));if(e&&typeof e==`object`)return e}let A=Path.join(e,`package.json`);if(await isRegularFile(A))try{let e=JSON.parse(await fs.readFile(A,`utf8`));if(e?.philia&&typeof e.philia==`object`)return e.philia}catch{}}export async function savePluginManifest(e,D){let A={};for(let[e,O]of Object.entries(D))O!==void 0&&O!==``&&(A[e]=O);await fs.writeFile(Path.join(e,`philia.yml`),YAML.stringify(A),`utf8`)}function expandHyphenUnderscoreVariants(e){let D=new Set;for(let O of e)O&&(D.add(O),O.includes(`-`)&&D.add(O.replaceAll(`-`,`_`)),O.includes(`_`)&&D.add(O.replaceAll(`_`,`-`)));return Array.from(D)}export async function resolveRustBinary(e,D,A,j){let M=A?.defaultRun||A?.bins[0]?.name||A?.packageName||j?.name||D,N=j?.bin||A?.metadata.bin,P=!!(N&&(N.includes(`/`)||N.includes(`\\`)));if(N){let D=Path.resolve(e,N);if(await isExecutableFile(D,P))return{binaryPath:D,expectedBinName:M};let O=withExe(D);if(O!==D&&await isExecutableFile(O,P))return{binaryPath:O,expectedBinName:M}}let F=(j?.profile||A?.metadata.profile||`release`)===`debug`?[`debug`,`release`]:[`release`,`debug`],I=[...process.env.CARGO_TARGET_DIR?[Path.resolve(e,process.env.CARGO_TARGET_DIR)]:[],Path.join(e,`target`)],L=expandHyphenUnderscoreVariants([...N&&!P?[N]:[],M,D,...A?.bins.map(e=>e.name)??[]]);for(let e of I)for(let D of F)for(let O of L){let A=Path.join(e,D,withExe(O));if(await isExecutableFile(A))return{binaryPath:A,expectedBinName:M}}let R=Path.join(e,`bin`);for(let e of L){let D=Path.join(R,withExe(e));if(await isExecutableFile(D))return{binaryPath:D,expectedBinName:M}}let z=await fs.readdir(R,{withFileTypes:!0}).catch(()=>[]),B=[];for(let e of z){if(!e.isFile())continue;let D=Path.join(R,e.name);await isExecutableFile(D)&&B.push(D)}if(B.length===1)return{binaryPath:B[0],expectedBinName:M};for(let D of L){let O=Path.join(e,withExe(D));if(await isExecutableFile(O))return{binaryPath:O,expectedBinName:M}}let V=await fs.readdir(e,{withFileTypes:!0}).catch(()=>[]),H=new Set([`Cargo.toml`,`Cargo.lock`,`rustfmt.toml`,`README.md`,`LICENSE`,`philia.yml`,`philia.yaml`,`philia.json`,`package.json`,`tsconfig.json`,`.gitignore`]);for(let O of V)if(!(!O.isFile()||H.has(O.name)||O.name.startsWith(`.`))&&!/\.(?:md|toml|ya?ml|json|lock|rs|ts|js|txt)$/i.test(O.name)&&(O.name.startsWith(`philia-rs-app-template`)||O.name.startsWith(`philia-rs`)||O.name.startsWith(`${D}-`)||O.name.startsWith(`${M}-`))){let D=Path.join(e,O.name);if(await isExecutableFile(D))return{binaryPath:D,expectedBinName:M}}return{binaryPath:void 0,expectedBinName:M}}export function getDefaultPluginDirs(e){let D=Path.resolve(e??(getRootDir()||`.`));return[Path.join(D,`plugin`),Path.join(D,`plugins`)]}export async function discoverPlugins(e=getDefaultPluginDirs()){let D=new Map;for(let A of e){let e=Path.resolve(A),j=Path.basename(e),M=await fs.readdir(e,{withFileTypes:!0}).catch(()=>[]);M.sort((e,D)=>e.name.localeCompare(D.name));for(let A of M){if(A.name.startsWith(`.`)||!A.isDirectory()&&!A.isSymbolicLink())continue;let M=Path.join(e,A.name);if(!(await fs.stat(M).catch(()=>null))?.isDirectory())continue;let N=await loadPluginManifest(M).catch(()=>void 0),P=Path.join(M,`Cargo.toml`),F=await isRegularFile(P)?await fs.readFile(P,`utf8`).catch(()=>``):``,I=F?parseCargoToml(F):void 0,L=!!I?.packageName,R=Path.join(M,`package.json`),z=await isRegularFile(R),B=N?.runtime===`rust`||N?.runtime===`rs`||N?.runtime===`binary`||!!N?.bin,V=N?.runtime===`typescript`||N?.runtime===`ts`||N?.runtime===`node`||N?.runtime===`javascript`,H=B||!V&&L,U=Path.join(M,`lib`,`app.js`),W=Path.join(M,`lib`,`impl.js`),G=Path.join(M,`src`,`app.ts`),K=Path.join(M,`src`,`impl.ts`),q=await isRegularFile(U),J=await isRegularFile(W),Y=await isRegularFile(G),X=await isRegularFile(K);if(!H&&(V||q||J||z&&(Y||X))){let e,k;if(z)try{let D=JSON.parse(await fs.readFile(R,`utf8`));e=typeof D.name==`string`?D.name:void 0,k=typeof D.description==`string`?D.description:void 0}catch{}let P=[],F={},I={};(J||X)&&(P.push(`impl`),J&&(F.impl=W),X&&(I.impl=K)),(q||Y)&&(P.push(`app`),q&&(F.app=U),Y&&(I.app=G));let L=resolveManifestRole(N);if(!P.length&&L&&P.push(...normalizeKinds(L)),!P.length)continue;D.has(A.name)||D.set(A.name,{name:A.name,dir:M,sourceDir:j,runtime:`typescript`,kinds:P,built:!!((!P.includes(`app`)||q)&&(!P.includes(`impl`)||J)),hasCargo:!1,packageName:e,description:resolveManifestDesc(N)||k,entryFiles:F,sourceFiles:I,manifest:N});continue}let{binaryPath:Z,expectedBinName:Q}=await resolveRustBinary(M,A.name,I,N);if(L||B||Z){let e=normalizeKinds(resolveManifestRole(N)||resolveManifestRole(I?.metadata));D.has(A.name)||D.set(A.name,{name:A.name,dir:M,sourceDir:j,runtime:`rust`,kinds:e,built:!!Z,hasCargo:L,packageName:I?.packageName||N?.name,description:resolveManifestDesc(N)||resolveManifestDesc(I?.metadata)||I?.description,binaryPath:Z,expectedBinName:Q,manifest:{...I?.metadata,...N}})}}}return Array.from(D.values())}function runCommandStreaming(D,O,k,j,M){let N=resolvePlatformCommand(D);return new Promise((D,P)=>{let F=child_process.spawn(N,O,{cwd:k,env:{...process.env,...M},stdio:[`ignore`,`pipe`,`pipe`],shell:process.platform===`win32`&&/\.(?:cmd|bat)$/i.test(N)}),I=``,L=``;F.stdout&&readline.createInterface({input:F.stdout}).on(`line`,e=>{I+=`${e}\n`,j?.info(e)}),F.stderr&&readline.createInterface({input:F.stderr}).on(`line`,e=>{L+=`${e}\n`,j?.info(e)}),F.once(`error`,e=>P(e)),F.once(`close`,e=>D({code:e??1,stdout:I,stderr:L}))})}export async function buildPlugin(e,D,O={}){if(e.runtime===`rust`){let k=e.manifest?.build;if(k){let[O,...A]=splitCommandArgs(k);if(!O)throw Error(`自定义构建命令不能为空`);let j=await runCommandStreaming(O,A,e.dir,D);if(j.code!==0)throw Error(`Rust 插件构建失败 (exit=${j.code}): ${j.stderr.trim()||k}`)}else if(e.hasCargo){let k=(O.profile||e.manifest?.profile||`release`)===`release`?[`build`,`--release`]:[`build`];D?.info(`正在编译 Rust 插件 ${e.name}: cargo ${k.join(` `)}`);let A;try{A=await runCommandStreaming(`cargo`,k,e.dir,D)}catch(e){throw e?.code===`ENOENT`?Error(`未找到 cargo 工具链，请先安装 Rust 或提供预编译二进制文件`):e}if(A.code!==0)throw Error(`cargo 编译失败 (exit=${A.code}): ${A.stderr.trim()}`)}else if(!e.binaryPath)throw Error(`Rust 插件 ${e.name} 不包含 Cargo.toml 且未找到预编译可执行文件`)}else{D?.info(`正在构建 TypeScript 插件 ${e.name}: pnpm run build`);let O=await runCommandStreaming(`pnpm`,[`run`,`build`],e.dir,D);if(O.code!==0)throw Error(`TypeScript 插件构建失败 (exit=${O.code}): ${O.stderr.trim()}`)}return(await discoverPlugins([Path.dirname(e.dir)])).find(D=>D.name===e.name)??e}export async function checkPlugin(e,D){if(e.runtime===`rust`){if(e.binaryPath){process.platform!==`win32`&&await fs.chmod(e.binaryPath,493).catch(()=>{});let D=await runCommandStreaming(e.binaryPath,[`--version`],e.dir);if(D.code===0)return{ok:!0,detail:D.stdout.trim()||e.binaryPath}}if(e.hasCargo){let O=await runCommandStreaming(`cargo`,[`check`],e.dir,D);return O.code===0?{ok:!0,detail:`cargo check 通过`}:{ok:!1,detail:O.stderr.trim()||`cargo check 失败 (${O.code})`}}return{ok:!!e.binaryPath,detail:e.binaryPath?`可执行文件就绪: ${e.binaryPath}`:`未找到可执行文件`}}let k=e.entryFiles?.app||e.entryFiles?.impl;return k?{ok:!0,detail:`入口文件就绪: ${k}`}:{ok:!1,detail:`尚未编译生成 lib/app.js 或 lib/impl.js`}}export async function clonePluginTemplate(e,D){let O=TEMPLATE_MIRRORS[D.mirror??`github`],k=D.runtime===`rust`?`${O}/philia-rs-app-template`:`${O}/Philia-App-Template`,A=[`clone`];D.branch&&A.push(`-b`,D.branch,`--depth`,`1`),A.push(k,e),D.logger?.info(`正在克隆模板仓库: git ${A.join(` `)}`);let j=await runCommandStreaming(`git`,A,process.cwd(),D.logger);if(j.code!==0)throw Error(`克隆模板失败 (exit=${j.code}): ${j.stderr.trim()}`)}function sanitizeCrateName(e){let D=e.trim().toLowerCase().replace(/[^a-z0-9_-]+/g,`-`).replace(/^-+|-+$/g,``);return D?/^[0-9]/.test(D)?`plugin-${D}`:D:`philia-rust-plugin`}export async function scaffoldRustPlugin(e,D={}){let A=Path.basename(e),j=sanitizeCrateName(D.name||A),N=D.philiaRsGit||`https://github.com/TRSSo/philia-rs.git`,P=e=>D.philiaRsPath?`{ path = "${Path.join(Path.resolve(D.philiaRsPath),`crates`,e).replace(/\\/g,`/`)}" }`:`{ git = "${N}" }`;await fs.mkdir(Path.join(e,`src`),{recursive:!0});let F=`[package]
name = "${j}"
description = "Philia Rust application plugin"
version = "0.1.0"
edition = "2024"
license = "LGPL-3.0"

[package.metadata.philia]
runtime = "rust"
type = "app"
role = "app"
profile = "release"

[dependencies]
async-trait = "0.1"
clap = { version = "4", features = ["derive"] }
philia-connect = ${P(`philia-connect`)}
philia-plugin = ${P(`philia-plugin`)}
philia-project = ${P(`philia-project`)}
philia-protocol = ${P(`philia-protocol`)}
philia-util = ${P(`philia-util`)}
regex = "1"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
serde_yaml_ng = "0.10"
tokio = { version = "1", features = ["full"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter", "fmt"] }
`,I=YAML.stringify({runtime:`rust`,type:`app`,profile:`release`});await Promise.all([fs.writeFile(Path.join(e,`Cargo.toml`),F,`utf8`),fs.writeFile(Path.join(e,`rustfmt.toml`),`edition = "2024"
tab_spaces = 2
`,`utf8`),fs.writeFile(Path.join(e,`philia.yml`),I,`utf8`),fs.writeFile(Path.join(e,`.gitignore`),`/target
/Log
`,`utf8`),fs.writeFile(Path.join(e,`src`,`main.rs`),`use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;

use clap::{Parser, Subcommand};
use philia_connect::{
  HandleMap, HttpRpcClient, RpcEndpoint, SessionEndpoint, SocketClient, SocketServer, WsClient,
  WsServer,
};
use philia_plugin::{CommandConfig, PluginAppConfig, PluginAppHost, PluginBuilder, PluginManager};
use philia_project::{
  LoggerConfig, ManagerConfig, PhiliaRpcConfig, PhiliaRpcPath, PhiliaRpcRole, PhiliaRpcType,
};
use philia_protocol::{EventSubscription, MessageSegment, PhiliaApi, PhiliaEvent, RpcApiClient};
use philia_util::{PhiliaError, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::Mutex;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

#[derive(Debug, Parser)]
#[command(version, about = "Philia Rust application plugin")]
struct Cli {
  #[arg(short, long, global = true)]
  config: Option<PathBuf>,
  #[command(subcommand)]
  command: Option<Commands>,
}

#[derive(Debug, Subcommand)]
enum Commands {
  /// Run the plugin project from a directory or config.yml
  Run {
    #[arg(default_value = ".")]
    dir: PathBuf,
    #[arg(long)]
    dry_run: bool,
  },
  /// Validate a project config.yml
  Check {
    #[arg(default_value = "config.yml")]
    file: PathBuf,
  },
  /// List registered plugins
  Plugins,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AppConfig {
  id: String,
  name: String,
  #[serde(default)]
  command: CommandConfig,
  philia: PhiliaRpcConfig,
  #[serde(skip_serializing_if = "Option::is_none")]
  logger: Option<LoggerConfig>,
  #[serde(skip_serializing_if = "Option::is_none")]
  manager: Option<ManagerConfig>,
}

impl AppConfig {
  fn load(path: &Path) -> Result<Self> {
    let raw = std::fs::read_to_string(path)
      .map_err(|e| PhiliaError::msg(format!("failed to read {}: {e}", path.display())))?;
    let cfg: Self = serde_yaml_ng::from_str(&raw)
      .map_err(|e| PhiliaError::msg(format!("invalid YAML configuration: {e}")))?;
    cfg.philia.verify()?;
    if let Some(ref mgr) = cfg.manager {
      mgr.verify()?;
    }
    Ok(cfg)
  }
}

fn register_plugins(manager: &mut PluginManager) {
  let hello_re = Regex::new(r"^hello(?:\\s+(.*))?$").expect("valid regex");
  let plugin = PluginBuilder::new("示例插件", "提供 /ping 与 /hello 示例命令。")
    .command_exact("ping", None, |ctx, args| async move {
      let reply = if args.is_empty() {
        "pong".to_string()
      } else {
        format!("pong: {args}")
      };
      ctx.reply(vec![MessageSegment::text(reply)]).await?;
      Ok(())
    })
    .command_regex(hello_re, None, |ctx, caps| async move {
      let target = caps
        .get(1)
        .and_then(|v| v.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(ctx.event.user.name.as_str());
      ctx
        .reply(vec![MessageSegment::text(format!("Hello, {target}!"))])
        .await?;
      Ok(())
    })
    .build();
  manager.register(plugin);
}

fn resolve_config_and_dir(input: &Path, explicit_cfg: Option<&Path>) -> (PathBuf, PathBuf) {
  let target = if let Some(cfg) = explicit_cfg {
    cfg.to_path_buf()
  } else if (input == Path::new(".") || input == Path::new("config.yml"))
    && let Ok(env_cfg) = std::env::var("PHILIA_CONFIG")
    && !env_cfg.trim().is_empty()
  {
    PathBuf::from(env_cfg)
  } else {
    input.to_path_buf()
  };

  if target.is_file() || target.extension().is_some_and(|e| e == "yml" || e == "yaml") {
    let base = target
      .parent()
      .filter(|p| !p.as_os_str().is_empty())
      .unwrap_or_else(|| Path::new("."))
      .to_path_buf();
    (target, base)
  } else {
    (target.join("config.yml"), target)
  }
}

fn normalize_lexical(path: &Path) -> PathBuf {
  let mut out = PathBuf::new();
  for comp in path.components() {
    match comp {
      Component::Prefix(p) => out.push(p.as_os_str()),
      Component::RootDir => out.push(comp.as_os_str()),
      Component::CurDir => {}
      Component::ParentDir => {
        if matches!(out.components().next_back(), Some(Component::Normal(_))) {
          out.pop();
        }
      }
      Component::Normal(seg) => out.push(seg),
    }
  }
  if out.as_os_str().is_empty() {
    PathBuf::from(".")
  } else {
    out
  }
}

fn resolve_rpc_path(base_dir: &Path, raw: &str) -> String {
  let trimmed = raw.trim();
  if trimmed.starts_with("tcp://")
    || trimmed.starts_with("ws://")
    || trimmed.starts_with("wss://")
    || trimmed.starts_with("http://")
    || trimmed.starts_with("https://")
    || trimmed.starts_with('\\0')
    || trimmed.starts_with(r"\\\\?\\pipe\\")
    || trimmed.starts_with(r"\\\\.\\pipe\\")
  {
    return trimmed.to_string();
  }
  if let Some(rest) = trimmed.strip_prefix("unix://") {
    let p = Path::new(rest);
    let joined = if p.is_absolute() {
      p.to_path_buf()
    } else {
      base_dir.join(p)
    };
    return format!("unix://{}", normalize_lexical(&joined).to_string_lossy());
  }
  if trimmed.starts_with("file://") {
    let p = philia_util::file_uri_to_path(trimmed);
    let joined = if p.is_absolute() { p } else { base_dir.join(p) };
    return normalize_lexical(&joined).to_string_lossy().into_owned();
  }
  let p = Path::new(trimmed);
  let joined = if p.is_absolute() {
    p.to_path_buf()
  } else {
    base_dir.join(p)
  };
  normalize_lexical(&joined).to_string_lossy().into_owned()
}

#[derive(Clone)]
struct DynEndpoint(Arc<dyn RpcEndpoint>);

#[async_trait::async_trait]
impl RpcEndpoint for DynEndpoint {
  fn id(&self) -> &str {
    self.0.id()
  }
  fn is_open(&self) -> bool {
    self.0.is_open()
  }
  async fn request_raw(&self, method: &str, params: Value) -> Result<Value> {
    self.0.request_raw(method, params).await
  }
}

async fn attach_endpoint(
  host: &PluginAppHost,
  connected: &Mutex<HashSet<String>>,
  endpoint: Arc<dyn RpcEndpoint>,
  subscribe: bool,
) -> Result<()> {
  let cid = endpoint.id().to_string();
  if connected.lock().await.contains(&cid) {
    return Ok(());
  }
  let api: Arc<dyn PhiliaApi> = Arc::new(RpcApiClient::new(Arc::new(DynEndpoint(Arc::clone(
    &endpoint,
  )))));
  let self_info = api.get_self_info(false).await?;
  if connected.lock().await.insert(cid.clone()) {
    info!(bot_id = %self_info.id, bot_name = %self_info.name, "connected to Philia implementation");
    host.connect_client(cid.clone(), api, self_info).await;
  }
  if subscribe {
    let subs: Vec<EventSubscription> = ["message", "notice", "request"]
      .into_iter()
      .map(|kind| EventSubscription {
        event_type: kind.to_string(),
        handle: "handle".to_string(),
        scene: None,
        uid: None,
        gid: None,
      })
      .collect();
    endpoint
      .request_raw("receiveEvent", json!({ "event": subs }))
      .await?;
  }
  Ok(())
}

async fn wait_for_shutdown_signal() {
  #[cfg(unix)]
  {
    use tokio::signal::unix::{SignalKind, signal};
    match signal(SignalKind::terminate()) {
      Ok(mut sigterm) => {
        tokio::select! {
          _ = tokio::signal::ctrl_c() => {}
          _ = sigterm.recv() => {}
        }
      }
      Err(_) => {
        let _ = tokio::signal::ctrl_c().await;
      }
    }
  }
  #[cfg(not(unix))]
  {
    let _ = tokio::signal::ctrl_c().await;
  }
}

async fn run_project(cfg: AppConfig, base_dir: PathBuf, dry_run: bool) -> Result<()> {
  let mut host = PluginAppHost::new(PluginAppConfig::new(
    cfg.id.clone(),
    cfg.name.clone(),
    cfg.command.clone(),
  ))?;
  register_plugins(&mut host.manager);
  let host = Arc::new(host);
  host.start().await;

  let connected = Arc::new(Mutex::new(HashSet::<String>::new()));
  let handle = HandleMap::new();
  {
    let host_ref = Arc::clone(&host);
    let conn_ref = Arc::clone(&connected);
    handle.set("handle", move |params: Value, ep: Arc<dyn RpcEndpoint>| {
      let host_ref = Arc::clone(&host_ref);
      let conn_ref = Arc::clone(&conn_ref);
      async move {
        let cid = ep.id().to_string();
        if !conn_ref.lock().await.contains(&cid) {
          let _ = attach_endpoint(&host_ref, &conn_ref, Arc::clone(&ep), false).await;
        }
        let ev: PhiliaEvent = serde_json::from_value(params)
          .map_err(|e| PhiliaError::msg(format!("invalid event: {e}")))?;
        host_ref.dispatch_event(&cid, ev).await;
        Ok(Value::Null)
      }
    });
  }

  let mut sock_clients = Vec::new();
  let mut ws_clients = Vec::new();
  let mut sock_server: Option<Arc<SocketServer>> = None;
  let mut ws_server: Option<Arc<WsServer>> = None;

  match (cfg.philia.rpc_type, cfg.philia.role) {
    (PhiliaRpcType::Socket, PhiliaRpcRole::Client) => {
      let list = match &cfg.philia.path {
        Some(PhiliaRpcPath::List(v)) => v.clone(),
        Some(PhiliaRpcPath::Single(s)) => vec![s.clone()],
        _ => return Err(PhiliaError::msg("missing Socket client path")),
      };
      for raw in list {
        let target = resolve_rpc_path(&base_dir, &raw);
        let cli = SocketClient::from_defaults(handle.clone());
        cli.connect(&target).await?;
        let ep: Arc<dyn RpcEndpoint> = Arc::clone(&cli) as Arc<dyn RpcEndpoint>;
        attach_endpoint(&host, &connected, ep, true).await?;
        sock_clients.push(cli);
      }
    }
    (PhiliaRpcType::WebSocket, PhiliaRpcRole::Client) => {
      let list = match &cfg.philia.path {
        Some(PhiliaRpcPath::List(v)) => v.clone(),
        Some(PhiliaRpcPath::Single(s)) => vec![s.clone()],
        _ => return Err(PhiliaError::msg("missing WebSocket client URL")),
      };
      for url in list {
        let cli = WsClient::from_defaults(handle.clone());
        cli.connect(&url).await?;
        let ep: Arc<dyn RpcEndpoint> = Arc::clone(&cli) as Arc<dyn RpcEndpoint>;
        attach_endpoint(&host, &connected, ep, true).await?;
        ws_clients.push(cli);
      }
    }
    (PhiliaRpcType::Http, PhiliaRpcRole::Client) => {
      let list = match &cfg.philia.path {
        Some(PhiliaRpcPath::List(v)) => v.clone(),
        Some(PhiliaRpcPath::Single(s)) => vec![s.clone()],
        _ => return Err(PhiliaError::msg("missing HTTP client URL")),
      };
      for url in list {
        let cli = Arc::new(HttpRpcClient::new(url));
        let ep: Arc<dyn RpcEndpoint> = cli;
        attach_endpoint(&host, &connected, ep, false).await?;
      }
    }
    (PhiliaRpcType::Socket, PhiliaRpcRole::Server) => {
      let target = match &cfg.philia.path {
        Some(PhiliaRpcPath::Single(s)) => resolve_rpc_path(&base_dir, s),
        Some(PhiliaRpcPath::Port(p)) => format!("tcp://127.0.0.1:{p}"),
        None => resolve_rpc_path(&base_dir, "Philia"),
        _ => return Err(PhiliaError::msg("invalid Socket server path")),
      };
      let srv = Arc::new(SocketServer::from_defaults(handle));
      srv.listen(&target).await?;
      sock_server = Some(srv);
    }
    (PhiliaRpcType::WebSocket, PhiliaRpcRole::Server) => {
      let addr = match &cfg.philia.path {
        Some(PhiliaRpcPath::Port(p)) => format!("127.0.0.1:{p}"),
        Some(PhiliaRpcPath::Single(s)) => s.clone(),
        _ => return Err(PhiliaError::msg("invalid WebSocket server port")),
      };
      let srv = Arc::new(WsServer::from_defaults(handle));
      srv.listen(&addr).await?;
      ws_server = Some(srv);
    }
    _ => return Err(PhiliaError::msg("unsupported HTTP Server role for plugin app")),
  }

  let watcher = if sock_server.is_some() || ws_server.is_some() {
    let ss = sock_server.clone();
    let ws = ws_server.clone();
    let host_ref = Arc::clone(&host);
    let conn_ref = Arc::clone(&connected);
    Some(tokio::spawn(async move {
      let mut ticker = tokio::time::interval(std::time::Duration::from_millis(25));
      loop {
        ticker.tick().await;
        let sessions = if let Some(ref s) = ss {
          s.clients()
        } else if let Some(ref w) = ws {
          w.clients()
        } else {
          Vec::new()
        };
        for session in sessions {
          if !session.is_open() {
            continue;
          }
          let id = session.id().to_string();
          if !conn_ref.lock().await.contains(&id) {
            let ep: Arc<dyn RpcEndpoint> = Arc::new(SessionEndpoint(session));
            if let Err(err) = attach_endpoint(&host_ref, &conn_ref, ep, true).await {
              warn!(client_id = %id, error = %err, "failed to attach inbound session");
            }
          }
        }
      }
    }))
  } else {
    None
  };

  if !dry_run {
    wait_for_shutdown_signal().await;
  }

  if let Some(w) = watcher {
    w.abort();
  }
  if let Some(s) = sock_server {
    s.close().await;
  }
  if let Some(w) = ws_server {
    w.close().await;
  }
  for c in sock_clients {
    c.close().await;
  }
  for c in ws_clients {
    c.close().await;
  }
  host.stop().await;
  Ok(())
}

#[tokio::main]
async fn main() -> ExitCode {
  let filter = std::env::var("PHILIA_LOG")
    .ok()
    .and_then(|v| EnvFilter::try_new(v).ok())
    .or_else(|| EnvFilter::try_from_default_env().ok())
    .unwrap_or_else(|| EnvFilter::new("info"));
  let _ = tracing_subscriber::fmt().with_env_filter(filter).try_init();

  let cli = Cli::parse();
  let explicit_cfg = cli.config.as_deref();
  let res: Result<()> = async {
    match cli.command {
      None | Some(Commands::Plugins) => {
        let mut mgr = PluginManager::default();
        register_plugins(&mut mgr);
        println!("Registered plugins ({}):", mgr.plugin_names().len());
        for name in mgr.plugin_names() {
          println!("  - {name}");
        }
        Ok(())
      }
      Some(Commands::Check { file }) => {
        let (cfg_path, _) = resolve_config_and_dir(&file, explicit_cfg);
        let cfg = AppConfig::load(&cfg_path)?;
        println!("OK: {} ({})", cfg.name, cfg_path.display());
        Ok(())
      }
      Some(Commands::Run { dir, dry_run }) => {
        let (cfg_path, base_dir) = resolve_config_and_dir(&dir, explicit_cfg);
        let cfg = AppConfig::load(&cfg_path)?;
        run_project(cfg, base_dir, dry_run).await
      }
    }
  }
  .await;

  match res {
    Ok(()) => ExitCode::SUCCESS,
    Err(err) => {
      eprintln!("error: {err}");
      ExitCode::FAILURE
    }
  }
}
`,`utf8`)])}export async function scaffoldTsPlugin(e,D={}){let A=Path.basename(e),j=sanitizeCrateName(D.name||`philia-${A}`);await fs.mkdir(Path.join(e,`src`,`app`),{recursive:!0});let M=JSON.stringify({name:j,version:`0.1.0`,description:`Philia TypeScript application plugin`,license:`LGPL-3.0`,type:`module`,scripts:{lint:`biome check --write src`,compile:`node -e "fs.rmSync('lib',{recursive:true,force:true})" && tsc`,minify:`minify lib`,build:`pnpm lint && pnpm compile && pnpm minify`},dependencies:{philia:`workspace:^`},exports:{".":`./lib/index.js`,"./*":`./lib/*/index.js`,"./*.js":`./lib/*.js`,"./package.json":`./package.json`}},null,2),N=JSON.stringify({include:[`src`],compilerOptions:{types:[`node`],rootDir:`src`,outDir:`lib`,strict:!0,module:`nodenext`,target:`esnext`,declaration:!1,allowSyntheticDefaultImports:!0}},null,2);await Promise.all([fs.writeFile(Path.join(e,`package.json`),`${M}\n`,`utf8`),fs.writeFile(Path.join(e,`tsconfig.json`),`${N}\n`,`utf8`),fs.writeFile(Path.join(e,`src`,`index.ts`),`export { hello } from "./app/hello.js"
export { Project } from "./app.js"
`,`utf8`),fs.writeFile(Path.join(e,`src`,`app.ts`),`import path from "node:path"
import { App } from "philia/plugin"

export class Project extends App.Project {
  constructor(config: App.IConfig) {
    super(config, path.join(import.meta.dirname, "app"))
  }
}
`,`utf8`),fs.writeFile(Path.join(e,`src`,`app`,`hello.ts`),`import { createPlugin } from "philia/plugin"

export const hello = new createPlugin("示例插件", "提供 /ping 与 /hello 示例命令。")
  .command("ping", async (ctx, args) => {
    await ctx.reply(args ? \`pong: \${args}\` : "pong")
  })
  .command(/^hello(?:\\s+(.*))?$/i, async (ctx, match) => {
    const target = match[1]?.trim() || ctx.event.user.name
    await ctx.reply(\`Hello, \${target}!\`)
  })
`,`utf8`)])}export function normalizeSocketClientPaths(e,O){return e.type!==`Socket`||e.role!==`Client`||!Array.isArray(e.path)||(e.path=e.path.map(e=>{if(e.startsWith(`tcp://`)||e.startsWith(`unix://`)||e.startsWith(`file://`)||e.startsWith(`\0`)||isWindowsPipePath(e)||Path.isAbsolute(e)||isWindowsDrivePath(e)||e.startsWith(`./`)||e.startsWith(`../`)||e.startsWith(`.\\`)||e.startsWith(`..\\`))return e;let A=Path.resolve(getProjectDir(e)),j=`Philia`,L=Path.join(A,`config.yml`);if(fss.existsSync(L))try{let e=YAML.parse(fss.readFileSync(L,`utf8`));typeof e?.philia?.path==`string`&&e.philia.path.trim()&&(j=e.philia.path.trim())}catch{}if(j.startsWith(`tcp://`)||j.startsWith(`\0`)||isWindowsPipePath(j))return j;if(j.startsWith(`unix://`)){let e=stripLocalSocketScheme(j).path;return Path.isAbsolute(e)||isWindowsDrivePath(e)?`unix://${e}`:`unix://${Path.join(A,e)}`}let R=j.startsWith(`file://`)?stripLocalSocketScheme(j).path:j;if(Path.isAbsolute(R)||isWindowsDrivePath(R))return`file://${R}`;let z=Path.join(A,R);if(O){let e=Path.relative(Path.resolve(O),z).replace(/\\/g,`/`);return Path.isAbsolute(e)||isWindowsDrivePath(e)?`file://${z}`:e.startsWith(`.`)?e:`./${e}`}let B=e.replace(/\\/g,`/`);return/^(?:Impl|App)\/[^/]+$/.test(B)?`../../${B}/${R}`:`file://${z}`})),e}export function buildRustPluginConfigSchema(e,O,A){if(A?.manifest?.schema){if(typeof A.manifest.schema==`object`)return A.manifest.schema;if(typeof A.manifest.schema==`string`&&A.dir){let e=Path.resolve(A.dir,A.manifest.schema);if(fss.existsSync(e))try{let O=fss.readFileSync(e,`utf8`),k=e.endsWith(`.json`)?JSON.parse(O):YAML.parse(O);if(k&&typeof k==`object`)return k}catch{}}}if(A?.dir){let e=Path.join(A.dir,`schema.json`);if(fss.existsSync(e))try{let O=JSON.parse(fss.readFileSync(e,`utf8`));if(O&&typeof O==`object`)return O}catch{}}return O===`impl`?defineConfigSchema(Type.Object({id:withPhilia(Type.String({minLength:1,format:`ulid`}),{title:`项目实例 ID`,autoGenerate:`ulid`,readonly:!0,widget:`hidden`,order:1}),name:withPhilia(Type.String({minLength:1,default:e}),{title:`Rust 实现端名称`,readonly:!0,skipInWizard:!0,order:2}),philia:createPhiliaRpcSchema(`App`),logger:createLoggerConfigSchema()}),{title:`${e} Rust 实现端配置`}):defineConfigSchema(Type.Object({id:withPhilia(Type.String({minLength:1,format:`ulid`}),{title:`项目实例 ID`,autoGenerate:`ulid`,readonly:!0,widget:`hidden`,order:1}),name:withPhilia(Type.String({minLength:1,default:e}),{title:`Rust 应用端名称`,readonly:!0,skipInWizard:!0,order:2}),command:createCommandConfigSchema(),philia:createPhiliaRpcSchema(`Impl`),logger:createLoggerConfigSchema()}),{title:`${e} Rust 应用端配置`})}async function createRustProjectConfig(e,D,O){let k=await renderCreateWizard(buildRustPluginConfigSchema(e,D,O),{resolveSource:Philia.Project.resolveDynamicSource,initialValues:{name:e}});return k.philia&&normalizeSocketClientPaths(k.philia),k}function forwardProcessLine(e,D,O=!1){let k=D.replace(ANSI_ESCAPE_RE,``).trim();k&&(/\bTRACE\b/.test(k)?e.trace(k):/\bDEBUG\b/.test(k)?e.debug(k):/\bWARN(?:ING)?\b/.test(k)?e.warn(k):/\b(?:ERROR|FATAL)\b|^error:/i.test(k)?e.error(k):/\bINFO\b/.test(k)?e.info(k):O?e.warn(k):e.info(k))}export class RustBinaryProject extends Common.Project{static pluginInfo;static pluginKind=`app`;static isRustBinary=!0;plugin;kind;child;autoExitOnChildStop=!1;startupCheckMs=150;stopTimeoutMs=3e3;stopping=!1;constructor(e,D,O){let k=new.target,A=D??k.pluginInfo,j=O??k.pluginKind;j===`app`&&e.command===void 0&&(e.command={prefix:`/`,split:` `}),super(e),this.plugin=A,this.kind=j}static getConfigSchema(e=`RustPlugin`){return buildRustPluginConfigSchema(e,RustBinaryProject.pluginKind,RustBinaryProject.pluginInfo)}static createClass(e,D){return class extends RustBinaryProject{static pluginInfo=e;static pluginKind=D;static getConfigSchema(O=e.name){return buildRustPluginConfigSchema(O,D,e)}static createConfig(O){return createRustProjectConfig(O,D,e)}}}static createConfig(e){return createRustProjectConfig(e,RustBinaryProject.pluginKind,RustBinaryProject.pluginInfo)}verifyConfig(){let e=this.constructor,D=this.kind??e.pluginKind;if(typeof this.config.id!=`string`||!this.config.id.trim())throw TypeError(`Rust 插件项目 id 必须为非空字符串`);if(typeof this.config.name!=`string`||!this.config.name.trim())throw TypeError(`Rust 插件项目 name 必须为非空字符串`);if(D===`app`&&this.config.command!==void 0&&(typeof this.config.command.prefix!=`string`||typeof this.config.command.split!=`string`))throw TypeError(`命令插件配置必须为字符串`)}async ensureBinary(){let e=Path.join(this.plugin.dir,`Cargo.toml`),D=await isRegularFile(e)?await fs.readFile(e,`utf8`).catch(()=>``):``,A=D?parseCargoToml(D):void 0,j=!!A?.packageName,M=await loadPluginManifest(this.plugin.dir).catch(()=>void 0)??this.plugin.manifest,{binaryPath:N}=await resolveRustBinary(this.plugin.dir,this.plugin.name,A,M);if(!N&&(j||M?.build)){let e=await buildPlugin({...this.plugin,hasCargo:j,manifest:M},this.logger,{profile:M?.profile});this.plugin=e,N=e.binaryPath}if(!N)throw Error(`未找到 Rust 插件 ${this.plugin.name} 的可执行文件（目录: ${this.plugin.dir}），请先编译或在 philia.yml 中指定 bin`);return process.platform!==`win32`&&await fs.chmod(N,493).catch(()=>{}),N}resolveArgs(e,D){let O=this.plugin.manifest?.args;return Array.isArray(O)?O.map(O=>O.replaceAll(`{dir}`,e).replaceAll(`{config}`,D)):[`run`]}async start(){if(this.child)throw Error(`Rust 插件项目已启动`);let D=await this.ensureBinary(),j=process.cwd(),N=Path.join(j,`config.yml`);if(await isRegularFile(N))try{let e=YAML.parse(await fs.readFile(N,`utf8`));if(e?.philia?.type===`Socket`&&e.philia.role===`Client`&&Array.isArray(e.philia.path)){let D=JSON.stringify(e.philia.path);normalizeSocketClientPaths(e.philia,j),JSON.stringify(e.philia.path)!==D&&await fs.writeFile(N,YAML.stringify(e),`utf8`)}}catch{}let P=this.resolveArgs(j,N);this.stopping=!1,this.logger.info(`启动 Rust 插件进程: ${D} ${P.join(` `)}`);let F=child_process.spawn(D,P,{cwd:j,env:{...process.env,PHILIA_PROJECT_DIR:j,PHILIA_CONFIG_PATH:N,PHILIA_CONFIG:N,PHILIA_PLUGIN_DIR:this.plugin.dir,PHILIA_MANAGED:`1`,PHILIA_MANAGER_HOSTED:`1`},stdio:[`ignore`,`pipe`,`pipe`],shell:process.platform===`win32`&&/\.(?:cmd|bat)$/i.test(D)});this.child=F;let I=[];F.stdout&&readline.createInterface({input:F.stdout}).on(`line`,e=>forwardProcessLine(this.logger,e,!1)),F.stderr&&readline.createInterface({input:F.stderr}).on(`line`,e=>{I.length>=20&&I.shift(),I.push(e),forwardProcessLine(this.logger,e,!0)}),await new Promise((e,D)=>{let O=!1,k=setTimeout(()=>{O||(O=!0,M(),e())},this.startupCheckMs),A=e=>{O||(O=!0,M(),this.child=void 0,D(e))},j=(k,A)=>{if(O)return;if(O=!0,M(),this.child=void 0,this.stopping){e();return}let j=I.join(`
`).trim();D(Error(`Rust 插件进程启动失败 (code=${k??`null`}, signal=${A??`none`})${j?`: ${j}`:``}`))},M=()=>{clearTimeout(k),F.off(`error`,A),F.off(`exit`,j)};F.once(`error`,A),F.once(`exit`,j)}),F.once(`exit`,(e,D)=>{this.child===F&&(this.child=void 0),this.stopping||(this.logger.error(`Rust 插件进程异常退出 (code=${e??`null`}, signal=${D??`none`})`),this.autoExitOnChildStop&&this.manager.stop().finally(()=>process.exit(e??1)))})}async stop(){let e=this.child;if(e){if(this.stopping=!0,this.child=void 0,e.exitCode!==null||e.signalCode!==null){this.stopping=!1;return}await new Promise(D=>{let O,k,A=()=>{clearTimeout(O),clearTimeout(k),D()};if(e.once(`exit`,A),process.platform===`win32`)try{e.kill()}catch{if(e.exitCode!==null||e.signalCode!==null){A();return}}else{let D=!1;try{D=e.kill(`SIGINT`)}catch{}if(!D&&e.exitCode===null&&e.signalCode===null)try{e.kill(`SIGTERM`)}catch{}O=setTimeout(()=>{if(e.exitCode===null&&e.signalCode===null)try{e.kill(`SIGTERM`)}catch{}},this.stopTimeoutMs),O.unref?.()}k=setTimeout(()=>{if(e.exitCode===null&&e.signalCode===null)try{e.kill(`SIGKILL`)}catch{}(e.exitCode!==null||e.signalCode!==null)&&A()},process.platform===`win32`?this.stopTimeoutMs:this.stopTimeoutMs+1e3),k.unref?.()}),this.stopping=!1}}}