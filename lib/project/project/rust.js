import child_process from"node:child_process";import fss from"node:fs";import fs from"node:fs/promises";import Path from"node:path";import readline from"node:readline";import*as inquirer from"@inquirer/prompts";import{ulid}from"ulid";import YAML from"yaml";import{isWindowsDrivePath,isWindowsPipePath,stripLocalSocketScheme}from"#connect/socket/address.js";import{getProjectDir,getRootDir}from"#util";import*as Common from"./common.js";import*as Philia from"./philia.js";export const TEMPLATE_MIRRORS={github:`https://github.com/TRSSo`,gitee:`https://gitee.com/TRSSo`,gitlab:`https://gitlab.com/TRSSo`,gitcode:`https://gitcode.com/TRSSo`};const ANSI_ESCAPE_RE=RegExp(`\x1B\\[[0-9;]*m`,`g`),WIN32_CMD_SHIMS=new Set([`pnpm`,`npm`,`npx`,`yarn`,`corepack`,`code`]);function withExe(e,x=process.platform){return x===`win32`&&!/\.(?:exe|cmd|bat)$/i.test(e)?`${e}.exe`:e}export function splitCommandArgs(e){let x=[],S=``,C=null;for(let w=0;w<e.length;w++){let T=e[w];C?T===C?C=null:S+=T:T===`"`||T===`'`?C=T:/\s/.test(T)?S&&=(x.push(S),``):S+=T}return S&&x.push(S),x}export function resolvePlatformCommand(e,x=process.platform){return x===`win32`&&!e.includes(`/`)&&!e.includes(`\\`)&&WIN32_CMD_SHIMS.has(e.toLowerCase())?`${e}.cmd`:e}function stripInlineTomlComment(e){let x=!1,S=!1,C=!1;for(let w=0;w<e.length;w++){let T=e[w];if(C){C=!1;continue}if(S&&T===`\\`){C=!0;continue}if(T===`'`&&!S)x=!x;else if(T===`"`&&!x)S=!S;else if(T===`#`&&!x&&!S)return e.slice(0,w)}return e}function parseTomlString(e){let x=e.trim();if(!(x.length<2)){if(x.startsWith(`"`)&&x.endsWith(`"`))return x.slice(1,-1).replace(/\\"/g,`"`).replace(/\\\\/g,`\\`);if(x.startsWith(`'`)&&x.endsWith(`'`))return x.slice(1,-1)}}function parseTomlStringArray(e){let x=e.trim();if(!x.startsWith(`[`)||!x.endsWith(`]`))return;let S=x.slice(1,-1).trim();if(!S)return[];let C=[],w=``,T=null,E=!1;for(let e of S){if(E){w+=`\\${e}`,E=!1;continue}if(T===`"`&&e===`\\`){E=!0;continue}if(!T&&(e===`"`||e===`'`))T=e,w+=e;else if(T&&e===T)T=null,w+=e;else if(!T&&e===`,`){let e=parseTomlString(w);e!==void 0&&C.push(e),w=``}else w+=e}if(w.trim()){let e=parseTomlString(w);e!==void 0&&C.push(e)}return C}export function parseCargoToml(e){let x={bins:[],metadata:{}},S=``,C,w=()=>{C?.name&&x.bins.push({name:C.name,path:C.path}),C=void 0};for(let T of e.split(/\r?\n/)){let e=stripInlineTomlComment(T).trim();if(!e)continue;if(e.startsWith(`[[`)&&e.endsWith(`]]`)){w(),S=e.slice(2,-2).trim(),S===`bin`&&(C={});continue}if(e.startsWith(`[`)&&e.endsWith(`]`)){w(),S=e.slice(1,-1).trim();continue}let E=e.indexOf(`=`);if(E===-1)continue;let D=e.slice(0,E).trim(),O=e.slice(E+1).trim();if(S===`package`){let e=parseTomlString(O);if(e===void 0)continue;D===`name`?x.packageName=e:D===`version`?x.version=e:D===`description`?x.description=e:D===`default-run`&&(x.defaultRun=e)}else if(S===`bin`&&C){let e=parseTomlString(O);if(e===void 0)continue;D===`name`?C.name=e:D===`path`&&(C.path=e)}else if(S===`package.metadata.philia`){if(D===`args`){let e=parseTomlStringArray(O);e&&(x.metadata.args=e);continue}let e=parseTomlString(O);if(e===void 0)continue;D===`type`||D===`role`||D===`kind`?x.metadata.type=e:D===`runtime`?x.metadata.runtime=e:D===`bin`?x.metadata.bin=e:D===`display_name`?x.metadata.display_name=e:D===`profile`&&(e===`release`||e===`debug`)?x.metadata.profile=e:D===`build`?x.metadata.build=e:(D===`desc`||D===`description`)&&(x.metadata.desc=e)}}return w(),x}function resolveManifestRole(e){return e?.type||e?.role||e?.kind}function resolveManifestDesc(e){return e?.desc||e?.description}export function normalizeKinds(e){let x=e?.trim().toLowerCase();return x===`impl`?[`impl`]:x===`both`||x===`all`||x===`app,impl`||x===`impl,app`?[`app`,`impl`]:[`app`]}async function isRegularFile(e){return!!(await fs.stat(e).catch(()=>null))?.isFile()}async function isExecutableFile(e,x=!1){let C=await fs.stat(e).catch(()=>null);return C?.isFile()?process.platform===`win32`?x||/\.(?:exe|cmd|bat)$/i.test(e):C.mode&73?!0:x:!1}export async function loadPluginManifest(e){for(let x of[`philia.yml`,`philia.yaml`]){let w=Path.join(e,x);if(await isRegularFile(w)){let e=YAML.parse(await fs.readFile(w,`utf8`));if(e&&typeof e==`object`)return e}}let x=Path.join(e,`philia.json`);if(await isRegularFile(x)){let e=JSON.parse(await fs.readFile(x,`utf8`));if(e&&typeof e==`object`)return e}let w=Path.join(e,`package.json`);if(await isRegularFile(w))try{let e=JSON.parse(await fs.readFile(w,`utf8`));if(e?.philia&&typeof e.philia==`object`)return e.philia}catch{}}export async function savePluginManifest(e,x){let w={};for(let[e,S]of Object.entries(x))S!==void 0&&S!==``&&(w[e]=S);await fs.writeFile(Path.join(e,`philia.yml`),YAML.stringify(w),`utf8`)}function expandHyphenUnderscoreVariants(e){let x=new Set;for(let S of e)S&&(x.add(S),S.includes(`-`)&&x.add(S.replaceAll(`-`,`_`)),S.includes(`_`)&&x.add(S.replaceAll(`_`,`-`)));return Array.from(x)}export async function resolveRustBinary(e,x,w,T){let E=w?.defaultRun||w?.bins[0]?.name||w?.packageName||T?.name||x,D=T?.bin||w?.metadata.bin,O=!!(D&&(D.includes(`/`)||D.includes(`\\`)));if(D){let x=Path.resolve(e,D);if(await isExecutableFile(x,O))return{binaryPath:x,expectedBinName:E};let S=withExe(x);if(S!==x&&await isExecutableFile(S,O))return{binaryPath:S,expectedBinName:E}}let k=(T?.profile||w?.metadata.profile||`release`)===`debug`?[`debug`,`release`]:[`release`,`debug`],A=[...process.env.CARGO_TARGET_DIR?[Path.resolve(e,process.env.CARGO_TARGET_DIR)]:[],Path.join(e,`target`)],j=expandHyphenUnderscoreVariants([...D&&!O?[D]:[],E,x,...w?.bins.map(e=>e.name)??[]]);for(let e of A)for(let x of k)for(let S of j){let w=Path.join(e,x,withExe(S));if(await isExecutableFile(w))return{binaryPath:w,expectedBinName:E}}let M=Path.join(e,`bin`);for(let e of j){let x=Path.join(M,withExe(e));if(await isExecutableFile(x))return{binaryPath:x,expectedBinName:E}}let N=await fs.readdir(M,{withFileTypes:!0}).catch(()=>[]),P=[];for(let e of N){if(!e.isFile())continue;let x=Path.join(M,e.name);await isExecutableFile(x)&&P.push(x)}if(P.length===1)return{binaryPath:P[0],expectedBinName:E};for(let x of j){let S=Path.join(e,withExe(x));if(await isExecutableFile(S))return{binaryPath:S,expectedBinName:E}}let F=await fs.readdir(e,{withFileTypes:!0}).catch(()=>[]),I=new Set([`Cargo.toml`,`Cargo.lock`,`rustfmt.toml`,`README.md`,`LICENSE`,`philia.yml`,`philia.yaml`,`philia.json`,`package.json`,`tsconfig.json`,`.gitignore`]);for(let S of F)if(!(!S.isFile()||I.has(S.name)||S.name.startsWith(`.`))&&!/\.(?:md|toml|ya?ml|json|lock|rs|ts|js|txt)$/i.test(S.name)&&(S.name.startsWith(`philia-rs-app-template`)||S.name.startsWith(`philia-rs`)||S.name.startsWith(`${x}-`)||S.name.startsWith(`${E}-`))){let x=Path.join(e,S.name);if(await isExecutableFile(x))return{binaryPath:x,expectedBinName:E}}return{binaryPath:void 0,expectedBinName:E}}export function getDefaultPluginDirs(e){let x=Path.resolve(e??(getRootDir()||`.`));return[Path.join(x,`plugin`),Path.join(x,`plugins`)]}export async function discoverPlugins(e=getDefaultPluginDirs()){let x=new Map;for(let w of e){let e=Path.resolve(w),T=Path.basename(e),E=await fs.readdir(e,{withFileTypes:!0}).catch(()=>[]);E.sort((e,x)=>e.name.localeCompare(x.name));for(let w of E){if(w.name.startsWith(`.`)||!w.isDirectory()&&!w.isSymbolicLink())continue;let E=Path.join(e,w.name);if(!(await fs.stat(E).catch(()=>null))?.isDirectory())continue;let D=await loadPluginManifest(E).catch(()=>void 0),O=Path.join(E,`Cargo.toml`),k=await isRegularFile(O)?await fs.readFile(O,`utf8`).catch(()=>``):``,A=k?parseCargoToml(k):void 0,j=!!A?.packageName,M=Path.join(E,`package.json`),N=await isRegularFile(M),P=D?.runtime===`rust`||D?.runtime===`rs`||D?.runtime===`binary`||!!D?.bin,F=D?.runtime===`typescript`||D?.runtime===`ts`||D?.runtime===`node`||D?.runtime===`javascript`,I=P||!F&&j,L=Path.join(E,`lib`,`app.js`),R=Path.join(E,`lib`,`impl.js`),z=Path.join(E,`src`,`app.ts`),B=Path.join(E,`src`,`impl.ts`),V=await isRegularFile(L),H=await isRegularFile(R),U=await isRegularFile(z),W=await isRegularFile(B);if(!I&&(F||V||H||N&&(U||W))){let e,C;if(N)try{let x=JSON.parse(await fs.readFile(M,`utf8`));e=typeof x.name==`string`?x.name:void 0,C=typeof x.description==`string`?x.description:void 0}catch{}let O=[],k={},A={};(H||W)&&(O.push(`impl`),H&&(k.impl=R),W&&(A.impl=B)),(V||U)&&(O.push(`app`),V&&(k.app=L),U&&(A.app=z));let j=resolveManifestRole(D);if(!O.length&&j&&O.push(...normalizeKinds(j)),!O.length)continue;x.has(w.name)||x.set(w.name,{name:w.name,dir:E,sourceDir:T,runtime:`typescript`,kinds:O,built:!!((!O.includes(`app`)||V)&&(!O.includes(`impl`)||H)),hasCargo:!1,packageName:e,description:resolveManifestDesc(D)||C,entryFiles:k,sourceFiles:A,manifest:D});continue}let{binaryPath:G,expectedBinName:K}=await resolveRustBinary(E,w.name,A,D);if(j||P||G){let e=normalizeKinds(resolveManifestRole(D)||resolveManifestRole(A?.metadata));x.has(w.name)||x.set(w.name,{name:w.name,dir:E,sourceDir:T,runtime:`rust`,kinds:e,built:!!G,hasCargo:j,packageName:A?.packageName||D?.name,description:resolveManifestDesc(D)||resolveManifestDesc(A?.metadata)||A?.description,binaryPath:G,expectedBinName:K,manifest:{...A?.metadata,...D}})}}}return Array.from(x.values())}function runCommandStreaming(x,S,C,T,E){let D=resolvePlatformCommand(x);return new Promise((x,O)=>{let k=child_process.spawn(D,S,{cwd:C,env:{...process.env,...E},stdio:[`ignore`,`pipe`,`pipe`],shell:process.platform===`win32`&&/\.(?:cmd|bat)$/i.test(D)}),A=``,j=``;k.stdout&&readline.createInterface({input:k.stdout}).on(`line`,e=>{A+=`${e}\n`,T?.info(e)}),k.stderr&&readline.createInterface({input:k.stderr}).on(`line`,e=>{j+=`${e}\n`,T?.info(e)}),k.once(`error`,e=>O(e)),k.once(`close`,e=>x({code:e??1,stdout:A,stderr:j}))})}export async function buildPlugin(e,x,S={}){if(e.runtime===`rust`){let C=e.manifest?.build;if(C){let[S,...w]=splitCommandArgs(C);if(!S)throw Error(`自定义构建命令不能为空`);let T=await runCommandStreaming(S,w,e.dir,x);if(T.code!==0)throw Error(`Rust 插件构建失败 (exit=${T.code}): ${T.stderr.trim()||C}`)}else if(e.hasCargo){let C=(S.profile||e.manifest?.profile||`release`)===`release`?[`build`,`--release`]:[`build`];x?.info(`正在编译 Rust 插件 ${e.name}: cargo ${C.join(` `)}`);let w;try{w=await runCommandStreaming(`cargo`,C,e.dir,x)}catch(e){throw e?.code===`ENOENT`?Error(`未找到 cargo 工具链，请先安装 Rust 或提供预编译二进制文件`):e}if(w.code!==0)throw Error(`cargo 编译失败 (exit=${w.code}): ${w.stderr.trim()}`)}else if(!e.binaryPath)throw Error(`Rust 插件 ${e.name} 不包含 Cargo.toml 且未找到预编译可执行文件`)}else{x?.info(`正在构建 TypeScript 插件 ${e.name}: pnpm run build`);let S=await runCommandStreaming(`pnpm`,[`run`,`build`],e.dir,x);if(S.code!==0)throw Error(`TypeScript 插件构建失败 (exit=${S.code}): ${S.stderr.trim()}`)}return(await discoverPlugins([Path.dirname(e.dir)])).find(x=>x.name===e.name)??e}export async function checkPlugin(e,x){if(e.runtime===`rust`){if(e.binaryPath){process.platform!==`win32`&&await fs.chmod(e.binaryPath,493).catch(()=>{});let x=await runCommandStreaming(e.binaryPath,[`--version`],e.dir);if(x.code===0)return{ok:!0,detail:x.stdout.trim()||e.binaryPath}}if(e.hasCargo){let S=await runCommandStreaming(`cargo`,[`check`],e.dir,x);return S.code===0?{ok:!0,detail:`cargo check 通过`}:{ok:!1,detail:S.stderr.trim()||`cargo check 失败 (${S.code})`}}return{ok:!!e.binaryPath,detail:e.binaryPath?`可执行文件就绪: ${e.binaryPath}`:`未找到可执行文件`}}let C=e.entryFiles?.app||e.entryFiles?.impl;return C?{ok:!0,detail:`入口文件就绪: ${C}`}:{ok:!1,detail:`尚未编译生成 lib/app.js 或 lib/impl.js`}}export async function clonePluginTemplate(e,x){let S=TEMPLATE_MIRRORS[x.mirror??`github`],C=x.runtime===`rust`?`${S}/philia-rs-app-template`:`${S}/Philia-App-Template`,w=[`clone`];x.branch&&w.push(`-b`,x.branch,`--depth`,`1`),w.push(C,e),x.logger?.info(`正在克隆模板仓库: git ${w.join(` `)}`);let T=await runCommandStreaming(`git`,w,process.cwd(),x.logger);if(T.code!==0)throw Error(`克隆模板失败 (exit=${T.code}): ${T.stderr.trim()}`)}function sanitizeCrateName(e){let x=e.trim().toLowerCase().replace(/[^a-z0-9_-]+/g,`-`).replace(/^-+|-+$/g,``);return x?/^[0-9]/.test(x)?`plugin-${x}`:x:`philia-rust-plugin`}export async function scaffoldRustPlugin(e,x={}){let w=Path.basename(e),T=sanitizeCrateName(x.name||w),E=x.philiaRsGit||`https://github.com/TRSSo/philia-rs.git`,O=e=>x.philiaRsPath?`{ path = "${Path.join(Path.resolve(x.philiaRsPath),`crates`,e).replace(/\\/g,`/`)}" }`:`{ git = "${E}" }`;await fs.mkdir(Path.join(e,`src`),{recursive:!0});let k=`[package]
name = "${T}"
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
philia-connect = ${O(`philia-connect`)}
philia-plugin = ${O(`philia-plugin`)}
philia-project = ${O(`philia-project`)}
philia-protocol = ${O(`philia-protocol`)}
philia-util = ${O(`philia-util`)}
regex = "1"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
serde_yaml_ng = "0.10"
tokio = { version = "1", features = ["full"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter", "fmt"] }
`,A=YAML.stringify({runtime:`rust`,type:`app`,profile:`release`});await Promise.all([fs.writeFile(Path.join(e,`Cargo.toml`),k,`utf8`),fs.writeFile(Path.join(e,`rustfmt.toml`),`edition = "2024"
tab_spaces = 2
`,`utf8`),fs.writeFile(Path.join(e,`philia.yml`),A,`utf8`),fs.writeFile(Path.join(e,`.gitignore`),`/target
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
`,`utf8`)])}export async function scaffoldTsPlugin(e,x={}){let w=Path.basename(e),T=sanitizeCrateName(x.name||`philia-${w}`);await fs.mkdir(Path.join(e,`src`,`app`),{recursive:!0});let E=JSON.stringify({name:T,version:`0.1.0`,description:`Philia TypeScript application plugin`,license:`LGPL-3.0`,type:`module`,scripts:{lint:`biome check --write src`,compile:`node -e "fs.rmSync('lib',{recursive:true,force:true})" && tsc`,minify:`minify lib`,build:`pnpm lint && pnpm compile && pnpm minify`},dependencies:{philia:`workspace:^`},exports:{".":`./lib/index.js`,"./*":`./lib/*/index.js`,"./*.js":`./lib/*.js`,"./package.json":`./package.json`}},null,2),D=JSON.stringify({include:[`src`],compilerOptions:{types:[`node`],rootDir:`src`,outDir:`lib`,strict:!0,module:`nodenext`,target:`esnext`,declaration:!1,allowSyntheticDefaultImports:!0}},null,2);await Promise.all([fs.writeFile(Path.join(e,`package.json`),`${E}\n`,`utf8`),fs.writeFile(Path.join(e,`tsconfig.json`),`${D}\n`,`utf8`),fs.writeFile(Path.join(e,`src`,`index.ts`),`export { hello } from "./app/hello.js"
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
`,`utf8`)])}export function normalizeSocketClientPaths(e,S){return e.type!==`Socket`||e.role!==`Client`||!Array.isArray(e.path)||(e.path=e.path.map(e=>{if(e.startsWith(`tcp://`)||e.startsWith(`unix://`)||e.startsWith(`file://`)||e.startsWith(`\0`)||isWindowsPipePath(e)||Path.isAbsolute(e)||isWindowsDrivePath(e)||e.startsWith(`./`)||e.startsWith(`../`)||e.startsWith(`.\\`)||e.startsWith(`..\\`))return e;let w=Path.resolve(getProjectDir(e)),T=`Philia`,E=Path.join(w,`config.yml`);if(fss.existsSync(E))try{let e=YAML.parse(fss.readFileSync(E,`utf8`));typeof e?.philia?.path==`string`&&e.philia.path.trim()&&(T=e.philia.path.trim())}catch{}if(T.startsWith(`tcp://`)||T.startsWith(`\0`)||isWindowsPipePath(T))return T;if(T.startsWith(`unix://`)){let e=stripLocalSocketScheme(T).path;return Path.isAbsolute(e)||isWindowsDrivePath(e)?`unix://${e}`:`unix://${Path.join(w,e)}`}let M=T.startsWith(`file://`)?stripLocalSocketScheme(T).path:T;if(Path.isAbsolute(M)||isWindowsDrivePath(M))return`file://${M}`;let N=Path.join(w,M);if(S){let e=Path.relative(Path.resolve(S),N).replace(/\\/g,`/`);return Path.isAbsolute(e)||isWindowsDrivePath(e)?`file://${N}`:e.startsWith(`.`)?e:`./${e}`}let P=e.replace(/\\/g,`/`);return/^(?:Impl|App)\/[^/]+$/.test(P)?`../../${P}/${M}`:`file://${N}`})),e}async function createRustProjectConfig(e,x){if(x===`impl`){let x=normalizeSocketClientPaths(await Philia.Project.createConfig(`App`));return{id:ulid(),name:e,philia:x}}let S={prefix:await inquirer.input({message:`请输入命令前缀:`,default:`/`,required:!0}),split:await inquirer.input({message:`请输入命令分隔符:`,default:` `})},C=normalizeSocketClientPaths(await Philia.Project.createConfig(`Impl`));return{id:ulid(),name:e,command:S,philia:C}}function forwardProcessLine(e,x,S=!1){let C=x.replace(ANSI_ESCAPE_RE,``).trim();C&&(/\bTRACE\b/.test(C)?e.trace(C):/\bDEBUG\b/.test(C)?e.debug(C):/\bWARN(?:ING)?\b/.test(C)?e.warn(C):/\b(?:ERROR|FATAL)\b|^error:/i.test(C)?e.error(C):/\bINFO\b/.test(C)?e.info(C):S?e.warn(C):e.info(C))}export class RustBinaryProject extends Common.Project{static pluginInfo;static pluginKind=`app`;static isRustBinary=!0;plugin;kind;child;autoExitOnChildStop=!1;startupCheckMs=150;stopTimeoutMs=3e3;stopping=!1;constructor(e,x,S){let C=new.target,w=x??C.pluginInfo,T=S??C.pluginKind;T===`app`&&e.command===void 0&&(e.command={prefix:`/`,split:` `}),super(e),this.plugin=w,this.kind=T}static createClass(e,x){return class extends RustBinaryProject{static pluginInfo=e;static pluginKind=x;static createConfig(e){return createRustProjectConfig(e,x)}}}static createConfig(e){return createRustProjectConfig(e,RustBinaryProject.pluginKind)}verifyConfig(){let e=this.constructor,x=this.kind??e.pluginKind;if(typeof this.config.id!=`string`||!this.config.id.trim())throw TypeError(`Rust 插件项目 id 必须为非空字符串`);if(typeof this.config.name!=`string`||!this.config.name.trim())throw TypeError(`Rust 插件项目 name 必须为非空字符串`);if(x===`app`&&this.config.command!==void 0&&(typeof this.config.command.prefix!=`string`||typeof this.config.command.split!=`string`))throw TypeError(`命令插件配置必须为字符串`)}async ensureBinary(){let e=Path.join(this.plugin.dir,`Cargo.toml`),x=await isRegularFile(e)?await fs.readFile(e,`utf8`).catch(()=>``):``,w=x?parseCargoToml(x):void 0,T=!!w?.packageName,E=await loadPluginManifest(this.plugin.dir).catch(()=>void 0)??this.plugin.manifest,{binaryPath:D}=await resolveRustBinary(this.plugin.dir,this.plugin.name,w,E);if(!D&&(T||E?.build)){let e=await buildPlugin({...this.plugin,hasCargo:T,manifest:E},this.logger,{profile:E?.profile});this.plugin=e,D=e.binaryPath}if(!D)throw Error(`未找到 Rust 插件 ${this.plugin.name} 的可执行文件（目录: ${this.plugin.dir}），请先编译或在 philia.yml 中指定 bin`);return process.platform!==`win32`&&await fs.chmod(D,493).catch(()=>{}),D}resolveArgs(e,x){let S=this.plugin.manifest?.args;return Array.isArray(S)?S.map(S=>S.replaceAll(`{dir}`,e).replaceAll(`{config}`,x)):[`run`]}async start(){if(this.child)throw Error(`Rust 插件项目已启动`);let x=await this.ensureBinary(),T=process.cwd(),E=Path.join(T,`config.yml`);if(await isRegularFile(E))try{let e=YAML.parse(await fs.readFile(E,`utf8`));if(e?.philia?.type===`Socket`&&e.philia.role===`Client`&&Array.isArray(e.philia.path)){let x=JSON.stringify(e.philia.path);normalizeSocketClientPaths(e.philia,T),JSON.stringify(e.philia.path)!==x&&await fs.writeFile(E,YAML.stringify(e),`utf8`)}}catch{}let O=this.resolveArgs(T,E);this.stopping=!1,this.logger.info(`启动 Rust 插件进程: ${x} ${O.join(` `)}`);let k=child_process.spawn(x,O,{cwd:T,env:{...process.env,PHILIA_PROJECT_DIR:T,PHILIA_CONFIG_PATH:E,PHILIA_CONFIG:E,PHILIA_PLUGIN_DIR:this.plugin.dir,PHILIA_MANAGED:`1`,PHILIA_MANAGER_HOSTED:`1`},stdio:[`ignore`,`pipe`,`pipe`],shell:process.platform===`win32`&&/\.(?:cmd|bat)$/i.test(x)});this.child=k;let A=[];k.stdout&&readline.createInterface({input:k.stdout}).on(`line`,e=>forwardProcessLine(this.logger,e,!1)),k.stderr&&readline.createInterface({input:k.stderr}).on(`line`,e=>{A.length>=20&&A.shift(),A.push(e),forwardProcessLine(this.logger,e,!0)}),await new Promise((e,x)=>{let S=!1,C=setTimeout(()=>{S||(S=!0,E(),e())},this.startupCheckMs),w=e=>{S||(S=!0,E(),this.child=void 0,x(e))},T=(C,w)=>{if(S)return;if(S=!0,E(),this.child=void 0,this.stopping){e();return}let T=A.join(`
`).trim();x(Error(`Rust 插件进程启动失败 (code=${C??`null`}, signal=${w??`none`})${T?`: ${T}`:``}`))},E=()=>{clearTimeout(C),k.off(`error`,w),k.off(`exit`,T)};k.once(`error`,w),k.once(`exit`,T)}),k.once(`exit`,(e,x)=>{this.child===k&&(this.child=void 0),this.stopping||(this.logger.error(`Rust 插件进程异常退出 (code=${e??`null`}, signal=${x??`none`})`),this.autoExitOnChildStop&&this.manager.stop().finally(()=>process.exit(e??1)))})}async stop(){let e=this.child;if(e){if(this.stopping=!0,this.child=void 0,e.exitCode!==null||e.signalCode!==null){this.stopping=!1;return}await new Promise(x=>{let S,C,w=()=>{clearTimeout(S),clearTimeout(C),x()};if(e.once(`exit`,w),process.platform===`win32`)try{e.kill()}catch{if(e.exitCode!==null||e.signalCode!==null){w();return}}else{let x=!1;try{x=e.kill(`SIGINT`)}catch{}if(!x&&e.exitCode===null&&e.signalCode===null)try{e.kill(`SIGTERM`)}catch{}S=setTimeout(()=>{if(e.exitCode===null&&e.signalCode===null)try{e.kill(`SIGTERM`)}catch{}},this.stopTimeoutMs),S.unref?.()}C=setTimeout(()=>{if(e.exitCode===null&&e.signalCode===null)try{e.kill(`SIGKILL`)}catch{}(e.exitCode!==null||e.signalCode!==null)&&w()},process.platform===`win32`?this.stopTimeoutMs:this.stopTimeoutMs+1e3),C.unref?.()}),this.stopping=!1}}}