import type { API } from "#protocol/type";
import type { Project } from "./app.js";
import type { BaseContext } from "./context.js";
export declare function runAppSandboxCapture(project: Project, req: API.SandboxCaptureReq, fallbackBaseCtx?: BaseContext): Promise<API.SandboxCaptureRes>;
