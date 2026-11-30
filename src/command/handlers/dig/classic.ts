import { isIpPrivate } from '../../../lib/ip.js';
import { InternalError } from '../../../lib/internal-error.js';
import {
	SECTION_REG_EXP,
	NEW_LINE_REG_EXP,
	IP_REG_EXP,
	SharedDigParser,
	type DnsSection,
	type DnsParseLoopResponse,
	type DnsParseLoopResponseJson,
} from './shared.js';
import { statusNameToStatusCodeMap } from './dig-status-code-map.js';
import type { FailureSource, TestStatus } from '../../../types.js';

export type DnsParseResponse = DnsParseLoopResponse & {
	status: TestStatus;
	failureSource?: FailureSource;
	rawOutput: string;
};

export type DnsParseResponseJson = DnsParseLoopResponseJson & {
	status: TestStatus;
	failureSource?: FailureSource;
	rawOutput: string;
};

const QUERY_TIME_REG_EXP = /Query\s+time:\s+(\d+)/;
const RESOLVER_REG_EXP = /SERVER:.*?\((.*?)\)/;
const STATUS_REG_EXP = /^;; ->>HEADER<<-.*\bstatus: ([^,\s]+)/;
const NUMERIC_STATUS_REG_EXP = /^(?:RESERVED|\?)(\d+)$/;

export const ClassicDigParser = {
	rewrite (rawOutput: string): string {
		const lines = rawOutput.split('\n');
		const isShort = lines.length <= 2;

		// In a long output only the ";; " lines are from dig itself. The other lines are DNS records and must stay as they are.
		return lines.map((line) => {
			if (!isShort && !line.startsWith(';; ')) {
				return line;
			}

			for (const ip of line.match(IP_REG_EXP) ?? []) {
				if (isIpPrivate(ip)) {
					line = line.replaceAll(ip, 'x.x.x.x');
				}
			}

			return line;
		}).join('\n');
	},

	parse (rawOutput: string): Error | DnsParseResponse {
		const lines = rawOutput.split(NEW_LINE_REG_EXP);

		if (lines.length < 6 || lines[0]?.startsWith(';; Got bad packet:')) {
			throw new InternalError(rawOutput);
		}

		return {
			...ClassicDigParser.parseLoop(lines),
			status: 'finished',
			rawOutput,
		};
	},

	toJsonOutput (result: Partial<DnsParseResponse>): DnsParseResponseJson {
		return {
			status: result.status!,
			...(result.status === 'failed' && { failureSource: result.failureSource }),
			rawOutput: result.rawOutput!,
			statusCodeName: result.statusCodeName ?? null,
			statusCode: result.statusCode ?? null,
			answers: result.answers ?? [],
			timings: {
				...(result.timings ?? { total: 0 }),
			},
			resolver: result.resolver ?? null,
		};
	},

	parseLoop (lines: string[]): DnsParseLoopResponse {
		const result: DnsParseLoopResponse = {
			statusCodeName: null,
			statusCode: null,
			header: [],
			answers: [],
			resolver: null,
			timings: { total: 0 },
		};

		let section = 'header';

		for (const line of lines) {
			const time = ClassicDigParser.getQueryTime(line);

			if (time !== undefined) {
				result.timings.total = time;
			}

			const status = ClassicDigParser.getStatus(line);

			if (status) {
				result.statusCodeName = status.statusCodeName;
				result.statusCode = status.statusCode;
			}

			const serverMatch = ClassicDigParser.getResolverServer(line);

			if (serverMatch) {
				result.resolver = serverMatch === 'x.x.x.x' ? 'private' : serverMatch;
			}

			let sectionChanged = false;

			if (line.length === 0) {
				section = '';
			} else {
				const sectionMatch = SECTION_REG_EXP.exec(line);

				if (sectionMatch && sectionMatch.length >= 2) {
					section = String(sectionMatch[2]).toLowerCase();
					sectionChanged = true;
				}
			}

			if (!section) {
				continue;
			}

			if (!result[section]) {
				result[section] = [];
			}

			if (!sectionChanged && line) {
				if (section === 'header') {
					result.header!.push(line);
				} else if (section === 'answer') {
					const sectionResult = ClassicDigParser.parseSection(line.split(/\s+/g), section);
					(result.answers).push(sectionResult);
				}
			}
		}

		return {
			statusCodeName: result.statusCodeName,
			statusCode: result.statusCode,
			answers: result.answers,
			resolver: result.resolver,
			timings: result.timings,
		};
	},

	parseSection (values: string[], section: string): DnsSection {
		if (![ 'answer', 'additional' ].includes(section)) {
			return {};
		}

		return SharedDigParser.parseSection(values);
	},

	getQueryTime (line: string): number | undefined {
		const result = QUERY_TIME_REG_EXP.exec(line);

		if (!result) {
			return;
		}

		return Number(result[1]);
	},

	getStatus (line: string): { statusCodeName: string; statusCode: number } | undefined {
		const statusCodeName = STATUS_REG_EXP.exec(line)?.[1];

		if (!statusCodeName) {
			return;
		}

		const statusCode = statusNameToStatusCodeMap[statusCodeName.toLowerCase()];

		if (statusCode !== undefined) {
			return { statusCodeName, statusCode };
		}

		const number = NUMERIC_STATUS_REG_EXP.exec(statusCodeName)?.[1];

		if (number === undefined) {
			return;
		}

		return { statusCodeName, statusCode: Number(number) };
	},

	getResolverServer (line: string): string | undefined {
		const result = RESOLVER_REG_EXP.exec(line);

		if (!result) {
			return;
		}

		return String(result[1]);
	},
};

export default ClassicDigParser;
