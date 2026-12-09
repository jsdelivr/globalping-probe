import { ExecaError } from 'execa';

export const isExecaError = (error: unknown): error is ExecaError => {
	return error instanceof ExecaError || (error as ExecaError | null | undefined)?.stderr !== undefined;
};

export const getExecaStdout = (error: ExecaError): string => error.stdout?.toString() ?? '';
