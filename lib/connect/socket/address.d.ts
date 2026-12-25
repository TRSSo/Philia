import Path from "node:path";
export declare function computeOverlongUdsPath(resolvedPath: string, pathImpl?: Pick<typeof Path, "resolve" | "dirname" | "basename" | "join">): string;
export declare function parseTcpAddress(path: string): {
	host: string;
	port: number;
};
export declare function isWindowsPipePath(raw: string): boolean;
export declare function isWindowsDrivePath(raw: string): boolean;
export declare function stripFileUri(raw: string): string;
export declare function stripLocalSocketScheme(raw: string): {
	path: string;
	forceFilesystemUds: boolean;
	isExplicitPipe: boolean;
	isExplicitAbstract: boolean;
};
export declare function resolveLocalSocketEndpoint(rawPath: string, platform?: string, pathImpl?: Pick<typeof Path, "resolve"> & Partial<Pick<typeof Path, "dirname" | "basename" | "join">>): {
	target: string;
	cleanupFile?: string;
};
