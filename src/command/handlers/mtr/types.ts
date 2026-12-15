import type { FailureSource, TestStatus } from '../../../types.js';

export type HopTimesType = {
	seq?: string;
	rtt?: number;
	arrival?: number;
};

export type HopStatsType = {
	min: number | null;
	max: number | null;
	avg: number | null;
	total: number;
	loss: number;
	rcv: number;
	drop: number;
	stDev: number | null;
	jMin: number | null;
	jMax: number | null;
	jAvg: number | null;
};

export type HopType = {
	asn: number[];
	displayAddress?: string;
	resolvedAddress?: string;
	resolvedHostname?: string;
	stats: HopStatsType;
	timings: HopTimesType[];
	duplicate?: boolean;
};

export type ProgressType = {
	rawOutput: string;
};

export type ResultType = {
	status: TestStatus;
	failureSource?: FailureSource;
	resolvedAddress?: string | null;
	resolvedHostname?: string | null;
	hops: HopType[];
	data: string[];
	rawOutput: string;
};

export type ResultTypeJson = {
	status: TestStatus;
	failureSource?: FailureSource;
	resolvedAddress: string | null;
	resolvedHostname: string | null;
	hops: Array<{
		asn: number[];
		resolvedAddress: string | null;
		resolvedHostname: string | null;
		stats: HopStatsType;
		timings: HopTimesType[];
	}>;
	rawOutput: string;
};
