export interface SystemdUnitOptions {
	name?: string;
	description?: string;
	workingDirectory?: string;
	execStart?: string;
	user?: string;
	env?: Record<string, string>;
}
export declare function generateSystemdUnit(options?: SystemdUnitOptions): string;
export declare function runServiceCli(args?: string[]): Promise<string | undefined>;
