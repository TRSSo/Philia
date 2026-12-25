export interface StartWebUiOptions {
	host?: string;
	port?: number;
	workspaceRoot?: string;
	token?: string;
}
export declare function resolveWebUiServerModule(workspaceRoot?: string): Promise<any>;
export declare function launchWebUi(opts?: StartWebUiOptions): Promise<any>;
