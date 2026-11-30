import Joi from 'joi';
import type { Socket } from 'socket.io-client';
import { execa, type ExecaChildProcess } from 'execa';
import tldts from 'tldts';
import type { CommandInterface, FailureSource } from '../types.js';
import { isExecaError } from '../helper/execa-error-check.js';
import { byLine } from '../lib/by-line.js';
import { isIP } from 'node:net';
import { isIpPrivate, normalizeIp } from '../lib/ip.js';
import { isExposed } from '../lib/internal-error.js';
import { ProgressBuffer } from '../helper/progress-buffer.js';
import { scopedLogger } from '../lib/logger.js';
import { InvalidOptionsException } from './exception/invalid-options-exception.js';
import { getProcessTimeout } from '../helper/timeout.js';
import { validateCommandOptions } from '../helper/validate-command-options.js';

import ClassicDigParser from './handlers/dig/classic.js';
import type {
	DnsParseResponse as DnsParseResponseClassic,
	DnsParseResponseJson as DnsParseResponseClassicJson,
} from './handlers/dig/classic.js';
import TraceDigParser from './handlers/dig/trace.js';
import type {
	DnsParseResponse as DnsParseResponseTrace,
	DnsParseResponseJson as DnsParseResponseTraceJson,
} from './handlers/dig/trace.js';
import { isDnsSection } from './handlers/dig/shared.js';
import type { DnsParseLoopResponse } from './handlers/dig/shared.js';

export type DnsOptions = {
	type: 'dns';
	inProgressUpdates: boolean;
	target: string;
	protocol: string;
	port: number;
	resolver?: string;
	trace: boolean;
	query: {
		type: string;
	};
	ipVersion: number;
	timeout: number;
};

export type DnsParseResponseJson = DnsParseResponseClassicJson | DnsParseResponseTraceJson;

const logger = scopedLogger('measurement:dns');
const resolverFailurePattern = /couldn't get address for|got bad packet:|connection (?:refused|timed out)|communications error|no servers could be reached/i;

const classifyDnsFailure = (error: unknown, output: string): FailureSource => {
	return (isExecaError(error) && error.timedOut) || resolverFailurePattern.test(output) ? 'resolver' : 'internal';
};

const failedResolverPattern = /^;; (?:Connection to|communications error to|UDP setup with) ([^#\s]+)#/gm;

// dig may try several resolvers; the last one it reports is the one that failed last.
const getFailedResolver = (output: string, options: DnsOptions): string | undefined => {
	const reported = [ ...output.matchAll(failedResolverPattern) ].at(-1)?.[1] ?? options.resolver ?? '';

	if (reported === 'x.x.x.x') {
		return 'private';
	}

	if (!isIP(reported)) {
		return undefined;
	}

	const resolver = normalizeIp(reported);
	return isIpPrivate(resolver) ? 'private' : resolver;
};

const isTrace = (output: unknown): output is DnsParseResponseTrace => Array.isArray((output as DnsParseResponseTrace).hops);

const allowedTypes = [ 'A', 'AAAA', 'ANY', 'CNAME', 'DNSKEY', 'DS', 'HTTPS', 'MX', 'NS', 'NSEC', 'PTR', 'RRSIG', 'SOA', 'TXT', 'SRV', 'SVCB' ];
const allowedProtocols = [ 'UDP', 'TCP' ];
const allowedIpVersions = [ 4, 6 ];

const dnsOptionsSchema = Joi.object<DnsOptions>({
	type: Joi.string().valid('dns'),
	inProgressUpdates: Joi.boolean(),
	target: Joi.string().required(),
	resolver: Joi.string().optional(),
	protocol: Joi.string().valid(...allowedProtocols).optional().default('udp'),
	port: Joi.number().port().optional().default(53),
	trace: Joi.boolean().optional().default(false),
	query: Joi.object({
		type: Joi.string().valid(...allowedTypes).optional().default('A'),
	}),
	ipVersion: Joi.when(Joi.ref('resolver'), {
		is: Joi.string().ip({ version: [ 'ipv4' ], cidr: 'forbidden' }).required(),
		then: Joi.valid(4).default(4),
		otherwise: Joi.when(Joi.ref('resolver'), {
			is: Joi.string().ip({ version: [ 'ipv6' ], cidr: 'forbidden' }).required(),
			then: Joi.valid(6).default(6),
			otherwise: Joi.valid(...allowedIpVersions).default(4),
		}),
	}),
	timeout: Joi.number().integer(),
});

export const argBuilder = (options: DnsOptions): string[] => {
	const protocolArg = options.protocol.toLowerCase() === 'tcp' ? '+tcp' : [];
	const resolverArg = options.resolver ? `@${options.resolver}` : [];
	const traceArg = options.trace ? [ '+trace', '+comments' ] : [];
	const queryArg = options.query.type === 'PTR' ? '-x' : [ '-t', options.query.type ];

	const args = [
		queryArg,
		options.target,
		resolverArg,
		[ '-p', String(options.port) ],
		`-${options.ipVersion}`,
		`+timeout=${options.trace ? 3 : Math.floor(options.timeout / 2)}`,
		'+tries=2',
		'+nofail',
		'+nocookie',
		'+nosplit',
		'+nsid',
		traceArg,
		protocolArg,
	].flat();

	return args;
};

export const dnsCmd = (options: DnsOptions): ExecaChildProcess => {
	const args = argBuilder(options);
	return execa('unbuffer', [ 'dig', ...args ], { timeout: getProcessTimeout(options.timeout) });
};

export class DnsCommand implements CommandInterface<DnsOptions> {
	constructor (private readonly cmd: typeof dnsCmd) {}

	async run (socket: Socket, measurementId: string, testId: string, options: DnsOptions): Promise<unknown> {
		const validationResult = validateCommandOptions(dnsOptionsSchema, options);

		if (validationResult.error) {
			throw new InvalidOptionsException('dns', validationResult.error);
		}

		const { value: cmdOptions } = validationResult;
		const buffer = new ProgressBuffer(socket, testId, measurementId, 'diff');
		let isResultPrivate = false;
		let result: Partial<DnsParseResponseClassic | DnsParseResponseTrace> = {};

		const cmd = this.cmd(cmdOptions);

		if (cmd.stdout && cmdOptions.inProgressUpdates) {
			const pStdout: string[] = [];
			byLine(cmd.stdout, (data: string) => {
				pStdout.push(data);

				let output = '';

				try {
					output = this.rewrite(pStdout.join(''), cmdOptions.trace);
					const parsedResult = this.parse(output, cmdOptions.trace);
					const isValid = this.validatePartialResult(parsedResult, cmd, cmdOptions);

					if (!isValid && !(parsedResult instanceof Error)) {
						isResultPrivate = this.hasResultPrivateIp(parsedResult, cmdOptions.target);
						return;
					}
				} catch (error: unknown) {
					if (isExposed(error)) {
						output = error.message;
					} else {
						logger.error(error);
						output = 'Test failed. Please try again.';
					}
				}

				buffer.pushProgress({ rawOutput: output.trim() });
			});
		}

		try {
			const cmdResult = await cmd;

			if (cmdResult.stdout.length === 0) {
				logger.error('Successful stdout is empty.', cmdResult);
			}

			const output = this.rewrite(cmdResult.stdout, cmdOptions.trace);
			const parsedResult = this.parse(output, cmdOptions.trace);

			if (parsedResult instanceof Error) {
				throw parsedResult;
			}

			isResultPrivate = this.hasResultPrivateIp(parsedResult, cmdOptions.target);

			result = this.failIfIncomplete(parsedResult);
		} catch (error: unknown) {
			let output = 'Test failed. Please try again.';

			if (isExposed(error)) {
				output = error.message;
			} else if (isExecaError(error) && error.timedOut) {
				output = this.rewrite(error.stdout.toString(), cmdOptions.trace).trim();
				output += `${output ? '\n\n' : ''}The measurement command timed out.`;
			} else if (isExecaError(error) && error.stdout.toString().length > 0) {
				output = this.rewrite(error.stdout.toString(), cmdOptions.trace);
			} else if (isExecaError(error)) {
				logger.error(error.shortMessage);
			} else {
				logger.error(error);
			}

			result = {
				status: 'failed',
				failureSource: classifyDnsFailure(error, output),
				rawOutput: output,
				...(!cmdOptions.trace ? { resolver: getFailedResolver(output, cmdOptions) } : {}),
			};
		}

		if (isResultPrivate) {
			result = {
				status: 'failed',
				failureSource: 'target',
				rawOutput: 'Private IP ranges are not allowed.',
				...(!cmdOptions.trace ? { resolver: (result as DnsParseResponseClassic).resolver } : {}),
			};
		}

		result.rawOutput = result.rawOutput!.trim();
		const out = this.toJsonOutput(result, cmdOptions.trace);
		buffer.pushResult(out);
		return out;
	}

	private validatePartialResult (parsedResult: Error | DnsParseResponseClassic | DnsParseResponseTrace, cmd: ExecaChildProcess, options: DnsOptions): boolean {
		if (parsedResult instanceof Error) {
			return parsedResult.message.includes('connection refused');
		}

		if (this.hasResultPrivateIp(parsedResult, options.target)) {
			cmd.kill('SIGKILL');
			return false;
		}

		return true;
	}

	private toJsonOutput (result: Partial<DnsParseResponseClassic | DnsParseResponseTrace>, trace: boolean): DnsParseResponseJson {
		if (trace) {
			return TraceDigParser.toJsonOutput(result as Partial<DnsParseResponseTrace>);
		}

		return ClassicDigParser.toJsonOutput(result as Partial<DnsParseResponseClassic>);
	}

	private hasResultPrivateIp (result: DnsParseResponseClassic | DnsParseResponseTrace, target: string): boolean {
		let privateResults = [];

		if (isTrace(result)) {
			privateResults = result.hops
				.flatMap((result: DnsParseLoopResponse) => result.answers)
				.filter((answer: unknown) => isDnsSection(answer) ? isIpPrivate(answer.value) : false);
		} else {
			privateResults = result.answers
				.filter((answer: unknown) => isDnsSection(answer) ? isIpPrivate(answer.value) : false);
		}

		if (privateResults.length > 0 && !(tldts.parse(target).isIcann)) {
			return true;
		}

		return false;
	}

	private failIfIncomplete (result: DnsParseResponseClassic | DnsParseResponseTrace): Partial<DnsParseResponseClassic | DnsParseResponseTrace> {
		const isComplete = (response: DnsParseLoopResponse) => response.statusCode !== null && Boolean(response.resolver);

		if (!isTrace(result) && isComplete(result)) {
			return result;
		}

		if (isTrace(result) && result.hops.length > 0 && result.hops.every(isComplete)) {
			return result;
		}

		return {
			status: 'failed',
			failureSource: 'resolver',
			rawOutput: result.rawOutput,
			...(!isTrace(result) ? { resolver: result.resolver } : {}),
		};
	}

	private rewrite (rawOutput: string, trace: boolean): string {
		if (!trace) {
			return ClassicDigParser.rewrite(rawOutput);
		}

		return TraceDigParser.rewrite(rawOutput);
	}

	private parse (rawOutput: string, trace: boolean): Error | DnsParseResponseClassic | DnsParseResponseTrace {
		if (!trace) {
			return ClassicDigParser.parse(rawOutput);
		}

		return TraceDigParser.parse(rawOutput);
	}
}
