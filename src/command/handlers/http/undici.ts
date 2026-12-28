import net, { isIP, isIPv6 } from 'node:net';
import type { LookupFunction } from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { Client } from 'undici';
import type { buildConnector } from 'undici';
import _ from 'lodash';
import { ProgressBuffer } from '../../../helper/progress-buffer.js';
import type { HttpOptions } from '../../http-command.js';
import { dnsLookup, type IpFamily } from '../../../lib/dns.js';
import { getFailureSource, InternalError } from '../../../lib/internal-error.js';
import type { FailureSource, TestStatus } from '../../../types.js';
import { callbackify } from '../../../lib/util.js';
import { isIpPrivate, normalizeIp } from '../../../lib/ip.js';
import { getErrorCode } from '../../../lib/error-code.js';
import { createMeasurementDeadline, getHttpDnsTimeout, MEASUREMENT_DNS_RESOLUTION_TIMEOUT_MESSAGE } from '../../../helper/timeout.js';
import { truncateHeaderPairs } from './truncate-headers.js';
import { truncateToWellFormedString } from './truncate-string.js';
import { scopedLogger } from '../../../lib/logger.js';

const logger = scopedLogger('measurement:http');

type TlsDetails = {
	authorized: boolean;
	protocol: string | null;
	cipherName: string;
	createdAt: string | null;
	expiresAt: string | null;
	error?: Error;
	subject: {
		alt?: string;
		CN?: string;
	};
	issuer: {
		CN?: string;
		O?: string;
		C?: string;
	};
	keyType: string | null;
	keyBits: number | null;
	serialNumber: string | null;
	fingerprint256: string;
	publicKey: string | null;
};

type Timings = {
	start: number | null;
	total: number | null;
	dns: number | null;
	tcp: number | null;
	tls: number | null;
	firstByte: number | null;
	download: number | null;
};

type Result = {
	status: TestStatus;
	failureSource?: FailureSource;
	resolvedAddress: string | null;
	httpVersion: string | null;
	headers: Record<string, string | string[]>;
	rawHeaders: string;
	rawBody: string;
	truncated: boolean;
	statusCode: number | null;
	statusCodeName: string | null;
	tls: TlsDetails | null;
	rawOutput: string;
};

export type OutputJson = {
	status: TestStatus;
	failureSource?: FailureSource;
	resolvedAddress: string | null;
	headers: Record<string, string | string[]>;
	rawHeaders: string | null;
	rawBody: string | null;
	truncated: boolean;
	statusCode: number | null;
	statusCodeName: string | null;
	timings: Omit<Timings, 'start'>;
	tls: TlsDetails | null;
	rawOutput: string | null;
};

type Decompressor = zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | zlib.ZstdDecompress;
type RequestPhase = 'dns' | 'tcp' | 'tls' | 'firstByte' | 'download';
type RequestState = { phase: RequestPhase; pendingSocket: net.Socket | null };

const lowerCaseKeys = (obj: Record<string, string>) => _.mapKeys(obj, (_value, key) => _.toLower(key)) as Record<string, string>;

const percentEncode = (value: string): string => Array.from(
	Buffer.from(value),
	byte => `%${byte.toString(16).padStart(2, '0').toUpperCase()}`,
).join('');

const encodeRequestTargetPart = (value: string, delimiters: string): string => value.replace(
	/%[\dA-Fa-f]{2}|[\u0000-\u0020\u007f-\u{10ffff}]|[?#]/gu,
	(match) => {
		if (match.startsWith('%')) {
			return match.toUpperCase();
		}

		if ('?#'.includes(match) && !delimiters.includes(match)) {
			return match;
		}

		return percentEncode(match);
	},
);

const timeoutMessages: Record<RequestPhase, string> = {
	dns: MEASUREMENT_DNS_RESOLUTION_TIMEOUT_MESSAGE,
	tcp: 'Request timed out while establishing the TCP connection.',
	tls: 'Request timed out during the TLS handshake.',
	firstByte: 'Request timed out while waiting for the first response byte.',
	download: 'Request timed out while downloading the response.',
};

const internalHttpErrorCodes = new Set([
	'EMFILE',
	'ENFILE',
	'ENOBUFS',
	'ENOMEM',
	'EAGAIN',
	'EBUSY',
	'ECANCELED',
	'EIO',
	'ENOSPC',
	'EADDRINUSE',
	'EADDRNOTAVAIL',
	'EAFNOSUPPORT',
	'ENETDOWN',
	'ENODEV',
	'ENONET',
	'EALREADY',
	'EBADF',
	'EDESTADDRREQ',
	'EFAULT',
	'EINTR',
	'EINVAL',
	'EISCONN',
	'ENOTSOCK',
	'ENOPROTOOPT',
	'ENOSYS',
	'ENOTSUP',
	'EPROTONOSUPPORT',
	'EPROTOTYPE',
	'ESOCKTNOSUPPORT',
	'EUNATCH',
	'EACCES',
	'EPERM',
	'ERR_SOCKET_CLOSED_BEFORE_CONNECTION',
	'ERR_INTERNAL_ASSERTION',
	'ERR_MEMORY_ALLOCATION_FAILED',
	'UND_ERR_INVALID_ARG',
	'UND_ERR_INVALID_RETURN_VALUE',
	'UND_ERR_REQ_CONTENT_LENGTH_MISMATCH',
	'UND_ERR_DESTROYED',
	'UND_ERR_CLOSED',
	'UND_ERR_ABORTED',
	'UND_ERR_NOT_SUPPORTED',
	'UND_ERR_BPL_MISSING_UPSTREAM',
]);

const isInternalHttpErrorCode = (code: string | undefined) => Boolean(code && (
	internalHttpErrorCodes.has(code)
	|| code.startsWith('ERR_INVALID_')
	|| code.startsWith('ERR_SOCKET_BAD_')
));

// Older Node versions silently drop concatenated frames or accept incomplete input.
// https://github.com/nodejs/node/pull/65865 and https://github.com/nodejs/node/pull/64593
const [ nodeMajor = 0, nodeMinor = 0 ] = process.versions.node.split('.').map(Number);
const supportsZstd = (nodeMajor === 24 && nodeMinor >= 22) || (nodeMajor === 26 && nodeMinor >= 10) || nodeMajor > 26;

const decompressors = Object.assign(Object.create(null), {
	'gzip': zlib.createGunzip,
	'x-gzip': zlib.createGunzip,
	'br': zlib.createBrotliDecompress,
	'deflate': zlib.createInflate,
	'compress': zlib.createInflate,
	'x-compress': zlib.createInflate,
	...supportsZstd && {
		// Limit the HTTP decoding window to 8 MiB (RFC 9659).
		zstd: () => zlib.createZstdDecompress({ params: { [zlib.constants.ZSTD_d_windowLogMax]: 23 } }),
	},
}) as Record<string, () => Decompressor>;

const acceptEncoding = supportsZstd ? 'gzip, deflate, br, zstd' : 'gzip, deflate, br';

const elapsedSince = (start: number) => Math.round(performance.now() - start);

const joinValues = (value: string | string[]) => [ value ].flat().join(', ');

// This function shouldn't be part of the class to avoid memory leaks.
function getConnector (
	options: HttpOptions,
	port: number,
	isHttps: boolean,
	dnsResolver: LookupFunction,
	result: Omit<Result, 'timings'>,
	timings: Timings,
	requestState: RequestState,
	onDnsLookupComplete: () => void,
): buildConnector.connector {
	return (connectorOptions, callback) => {
		timings.start = performance.now();
		requestState.phase = isIP(connectorOptions.hostname) === 0 ? 'dns' : 'tcp';

		const tcpSocket = net.connect({
			host: connectorOptions.hostname,
			port: Number(connectorOptions.port) || port,
			autoSelectFamily: false,
			family: options.ipVersion,
			lookup: dnsResolver,
		});

		requestState.pendingSocket = tcpSocket;

		tcpSocket.on('lookup', (error, address) => {
			onDnsLookupComplete();

			if (error) {
				// Handled in onError().
				return;
			}

			requestState.phase = 'tcp';

			if (isIpPrivate(address)) {
				tcpSocket.destroy();
				callback(new InternalError('Private IP ranges are not allowed.', true, 'target'), null);
				return;
			}

			timings.dns = elapsedSince(timings.start!);
			result.resolvedAddress = address;
		});

		tcpSocket.on('error', (err) => {
			callback(err, null);
		});

		tcpSocket.on('connect', () => {
			if (
				!tcpSocket.remoteAddress
				|| tcpSocket.remoteAddress === tcpSocket.localAddress
				|| isIpPrivate(tcpSocket.remoteAddress)
			) {
				tcpSocket.destroy();
				callback(new InternalError('Private IP ranges are not allowed.', true, 'target'), null);
				return;
			}

			timings.tcp = elapsedSince(timings.start!) - (timings.dns ?? 0);
			requestState.phase = isHttps ? 'tls' : 'firstByte';

			if (!result.resolvedAddress && tcpSocket.remoteAddress) {
				result.resolvedAddress = tcpSocket.remoteAddress;
			}

			if (!isHttps) {
				result.httpVersion = '1.1';

				// This is required to detect HTTP/1.0.
				const onFirstData = (chunk: Buffer) => {
					const firstLine = chunk.toString('ascii', 0, 20);
					const match = /^HTTP\/(\d\.\d)/.exec(firstLine);

					if (match?.[1]) {
						result.httpVersion = match[1];
					}

					tcpSocket.removeListener('data', onFirstData);
				};

				tcpSocket.prependListener('data', onFirstData);
				requestState.pendingSocket = null;
				callback(null, tcpSocket);
				return;
			}

			const tlsSocket = tls.connect({
				socket: tcpSocket,
				host: connectorOptions.hostname,
				servername: options.request.host || (!isIP(connectorOptions.hostname) ? connectorOptions.hostname : undefined),
				rejectUnauthorized: false,
				ciphers: `${tls.DEFAULT_CIPHERS}:@SECLEVEL=1`,
				ALPNProtocols: options.protocol === 'HTTP2' ? [ 'h2' ] : [ 'http/1.1' ],
			});

			requestState.pendingSocket = tlsSocket;

			tlsSocket.on('error', (err: Error) => {
				callback(err, null);
			});

			tlsSocket.on('secureConnect', () => {
				timings.tls = elapsedSince(timings.start!) - (timings.dns ?? 0) - (timings.tcp ?? 0);
				requestState.phase = 'firstByte';
				const cert = tlsSocket.getPeerCertificate();
				const alpn = tlsSocket.alpnProtocol;

				if (options.protocol === 'HTTP2' && alpn !== 'h2') {
					tlsSocket.destroy();
					callback(new Error('HTTP/2 is not supported by the server.'), null);
					return;
				}

				result.httpVersion = alpn === 'h2' ? '2.0' : alpn === 'h3' ? '3' : '1.1';

				result.tls = {
					authorized: tlsSocket.authorized,
					protocol: tlsSocket.getProtocol(),
					cipherName: tlsSocket.getCipher()?.name,
					...(tlsSocket.authorizationError ? { error: tlsSocket.authorizationError } : {}),
					createdAt: cert.valid_from ? (new Date(cert.valid_from)).toISOString() : null,
					expiresAt: cert.valid_to ? (new Date(cert.valid_to)).toISOString() : null,
					issuer: {
						...(cert.issuer?.C ? { C: joinValues(cert.issuer.C) } : {}),
						...(cert.issuer?.O ? { O: joinValues(cert.issuer.O) } : {}),
						...(cert.issuer?.CN ? { CN: joinValues(cert.issuer.CN) } : {}),
					},
					subject: {
						...(cert.subject?.CN ? { CN: joinValues(cert.subject.CN) } : {}),
						...(cert.subjectaltname ? { alt: cert.subjectaltname } : {}),
					},
					keyType: cert.asn1Curve || cert.nistCurve ? 'EC' : cert.modulus || cert.exponent ? 'RSA' : null,
					keyBits: cert.bits || null,
					serialNumber: cert.serialNumber?.match(/.{2}/g)?.join(':') ?? null,
					fingerprint256: cert.fingerprint256,
					publicKey: cert.pubkey?.toString('hex').toUpperCase().match(/.{2}/g)?.join(':') ?? null,
				};

				requestState.pendingSocket = null;
				callback(null, tlsSocket);
			});
		});

		return tcpSocket;
	};
}

export class HttpHandler {
	private readonly DOWNLOAD_LIMIT: number = 10_000;
	private readonly origin: string;
	private readonly requestTarget: string;
	private readonly port: number;
	private readonly isHttps: boolean;
	private undiciClient!: Client;
	private requestState!: RequestState;
	private readonly result: Omit<Result, 'timings'>;
	private readonly timings: Timings = {
		start: null,
		total: null,
		dns: null,
		tcp: null,
		tls: null,
		firstByte: null,
		download: null,
	};

	private resolve!: (value: unknown) => void;
	private timeoutTimer: NodeJS.Timeout | null = null;
	private dnsTimeoutSignal: AbortSignal | null = null;
	private readonly bodyDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
	private decompressor: Decompressor | null = null;
	private decompressorHasData = false;
	private done = false;

	constructor (
		private readonly options: HttpOptions,
		private readonly buffer: ProgressBuffer,
	) {
		const targetAddress = isIP(options.target) ? normalizeIp(options.target) : null;
		this.result = this.getInitialResult(targetAddress && !isIpPrivate(targetAddress) ? targetAddress : null);
		this.port = options.port ? options.port : (options.protocol === 'HTTP' ? 80 : 443);
		this.isHttps = options.protocol !== 'HTTP';
		this.origin = `${this.isHttps ? 'https' : 'http'}://${isIPv6(options.target) ? `[${options.target}]` : options.target}:${this.port}`;

		const rawPath = options.request.path.startsWith('/') ? options.request.path : `/${options.request.path}`;
		const path = encodeRequestTargetPart(rawPath, '?#');
		const rawQuery = options.request.query.startsWith('?') ? options.request.query.slice(1) : options.request.query;
		const query = options.request.query.length > 0 ? `?${encodeRequestTargetPart(rawQuery, '#')}` : '';
		this.requestTarget = `${path}${query}`;
	}

	public async run (measurementId: string) {
		const promise = new Promise((resolve) => { this.resolve = resolve; });
		const server = this.options.resolver;
		const targetIsHostname = isIP(this.options.target) === 0;
		const deadline = createMeasurementDeadline(this.options.timeout);
		this.dnsTimeoutSignal = targetIsHostname ? deadline.signalFor(getHttpDnsTimeout(this.options.timeout)) : null;
		this.dnsTimeoutSignal?.addEventListener('abort', this.handleDnsTimeout, { once: true });

		const dnsResolver = callbackify((hostname: string, options: { family: IpFamily }) => dnsLookup(hostname, {
			family: options.family,
			...(server ? { server } : {}),
			...(this.dnsTimeoutSignal ? { signal: this.dnsTimeoutSignal } : {}),
		}), true);
		const allowH2 = this.options.protocol === 'HTTP2';
		const requestState: RequestState = { phase: targetIsHostname ? 'dns' : 'tcp', pendingSocket: null };
		this.requestState = requestState;
		const connector = getConnector(this.options, this.port, this.isHttps, dnsResolver, this.result, this.timings, requestState, this.clearDnsTimeout);
		this.undiciClient = new Client(this.origin, { connect: connector, allowH2 });

		this.timeoutTimer = setTimeout(
			() => this.handleError(timeoutMessages[requestState.phase], requestState.phase === 'dns' ? 'resolver' : 'target', true),
			deadline.remainingMs(),
		);

		this.undiciClient.dispatch({
			path: this.requestTarget,
			method: this.options.request.method,
			headers: {
				...lowerCaseKeys({
					'Accept-Encoding': acceptEncoding,
					...this.options.request.headers,
				}),
				'user-agent': 'globalping probe (https://github.com/jsdelivr/globalping)',
				'x-globalping-measurement-id': measurementId,
				'host': this.options.request.host ?? this.options.target,
				'connection': 'close',
			},
		}, {
			onRequestStart: () => {},
			onResponseError: (_controller, err) => this.handleError(err, 'target'),
			onResponseStart: (controller, statusCode, responseHeaders, statusText) => {
				this.timings.firstByte = elapsedSince(this.timings.start!) - (this.timings.dns ?? 0) - (this.timings.tcp ?? 0) - (this.timings.tls ?? 0);
				requestState.phase = 'download';

				if (statusCode < 200) {
					return;
				}

				this.result.statusCode = statusCode;
				this.result.statusCodeName = statusText ?? null;

				const rawHeaderPairs = [];
				const headers = controller.rawHeaders ?? responseHeaders;

				if (headers) {
					const entries: [string, string][] = Array.isArray(headers)
						// HTTP/1.x: headers is a flat [name, value, name, value, ...] array.
						? _.chunk<string | Buffer>(headers, 2).map(([ k, v ]) => [ String(k), String(v) ])
						// HTTP/2: headers is a { name: value } object.
						: _.toPairs(headers).map(([ k, v ]) => [ k, String(v) ]);

					const truncatedPairs = truncateHeaderPairs(entries);

					if (truncatedPairs.truncated) {
						this.result.truncated = true;
					}

					for (const [ key, value ] of truncatedPairs.headers) {
						const lowKey = key.toLowerCase();
						const previous = this.result.headers[lowKey];

						if (Array.isArray(previous)) {
							previous.push(value);
						} else if (previous) {
							this.result.headers[lowKey] = [ previous, value ];
						} else {
							this.result.headers[lowKey] = value;
						}

						rawHeaderPairs.push(`${key}: ${value}`);
					}
				}

				this.result.rawHeaders = rawHeaderPairs.join('\n');
				this.setupDecompressor();
			},
			onResponseData: (controller, chunk) => {
				if (this.decompressor) {
					this.decompressorHasData = true;
					this.decompressor.write(chunk);
					return;
				}

				if (!this.onHttpData(chunk)) {
					controller.pause();
				}
			},
			onResponseEnd: () => {
				if (this.decompressor && this.decompressorHasData) {
					this.decompressor.end();
					return;
				}

				this.onHttpEnd();
			},
		});

		return promise;
	}

	public urlBuilder (): string {
		return `${this.origin}${this.requestTarget}`;
	}

	private setupDecompressor () {
		const encodingHeader = this.result.headers['content-encoding'];
		const encoding = typeof encodingHeader === 'string' ? encodingHeader?.toLowerCase() : null;

		if (!encoding) {
			return;
		}

		const decompressor = decompressors[encoding];

		if (!decompressor) {
			return;
		}

		this.decompressor = decompressor();
		this.decompressor.on('data', this.onHttpData);
		this.decompressor.on('end', this.onHttpEnd);
		this.decompressor.on('error', (err: Error) => this.handleError(err, 'target'));
	}

	private onHttpData = (chunk: Buffer) => {
		let text = this.bodyDecoder.decode(chunk, { stream: true });

		// At the exact limit, flush any buffered partial character so
		// appendBody() can detect truncation without waiting for more data.
		if (this.result.rawBody.length + text.length === this.DOWNLOAD_LIMIT) {
			text += this.bodyDecoder.decode();
		}

		return this.appendBody(text);
	};

	private onHttpEnd = () => {
		if (this.appendBody(this.bodyDecoder.decode())) {
			this.handleSuccess();
		}
	};

	private appendBody (dataString: string) {
		if (!dataString) {
			return true;
		}

		const isFirstMessage = this.result.rawBody.length === 0;
		const remaining = this.DOWNLOAD_LIMIT - this.result.rawBody.length;

		if (dataString.length > remaining) {
			dataString = truncateToWellFormedString(dataString, remaining);
			this.result.rawBody += dataString;
			this.result.truncated = true;
			this.pushProgress(isFirstMessage, dataString);
			this.handleSuccess();
			return false;
		}

		this.result.rawBody += dataString;
		this.pushProgress(isFirstMessage, dataString);
		return true;
	}

	private pushProgress (isFirstMessage: boolean, dataString: string) {
		if (!this.options.inProgressUpdates) {
			return;
		}

		let rawOutput = '';

		if (isFirstMessage) {
			rawOutput += `HTTP/${this.result.httpVersion} ${this.result.statusCode}\n${this.result.rawHeaders}\n\n`;
		}

		rawOutput += dataString;

		this.buffer.pushProgress({
			...(isFirstMessage && { rawHeaders: this.result.rawHeaders }),
			rawBody: dataString,
			rawOutput,
		});
	}

	private getInitialResult (resolvedAddress: string | null) {
		return {
			status: 'finished' as 'finished' | 'failed',
			resolvedAddress,
			httpVersion: null,
			headers: {} as Record<string, string>,
			rawHeaders: '',
			rawBody: '',
			rawOutput: '',
			truncated: false,
			statusCode: null,
			statusCodeName: null,
			tls: null,
		};
	}

	private cleanup () {
		clearTimeout(this.timeoutTimer!);
		this.clearDnsTimeout();
		this.decompressor?.destroy();
		this.undiciClient.destroy().catch((error: Error) => logger.error(error));
		// Undici only receives the socket once the connector succeeds.
		this.requestState.pendingSocket?.destroy(new Error('Measurement ended before the connection was established.'));
		this.requestState.pendingSocket = null;
	}

	private clearDnsTimeout = () => {
		this.dnsTimeoutSignal?.removeEventListener('abort', this.handleDnsTimeout);
		this.dnsTimeoutSignal = null;
	};

	private handleDnsTimeout = () => {
		this.handleError(new InternalError(timeoutMessages.dns, true, 'resolver'), 'resolver', true);
	};

	private handleSuccess = () => {
		if (this.done) {
			return;
		}

		this.done = true;
		const elapsed = elapsedSince(this.timings.start!);
		this.timings.download = elapsed - (this.timings.dns ?? 0) - (this.timings.tcp ?? 0) - (this.timings.tls ?? 0) - (this.timings.firstByte ?? 0);
		this.timings.total = elapsed;

		if (this.options.request.method === 'HEAD' || !this.result.rawBody) {
			this.result.rawOutput = `HTTP/${this.result.httpVersion} ${this.result.statusCode}\n${this.result.rawHeaders}`;
		} else {
			this.result.rawOutput = `HTTP/${this.result.httpVersion} ${this.result.statusCode}\n${this.result.rawHeaders}\n\n${this.result.rawBody}`;
		}

		this.cleanup();
		this.sendResult();
	};

	private handleError = (error: Error | string, fallbackSource: FailureSource, preserveCompletedState = false) => {
		if (this.done) {
			return;
		}

		this.done = true;

		if (preserveCompletedState || this.result.statusCode !== null) {
			this.result.rawBody = '';
		} else {
			Object.assign(this.result, this.getInitialResult(this.result.resolvedAddress));
		}

		this.result.status = 'failed';
		const code = getErrorCode(error);
		const codeFallback = isInternalHttpErrorCode(code) ? 'internal' : fallbackSource;
		const failureSource = getFailureSource(error, codeFallback);
		const message = code === 'ETIMEOUT' && failureSource === 'resolver'
			? MEASUREMENT_DNS_RESOLUTION_TIMEOUT_MESSAGE
			: error instanceof Error ? error.message : error;
		this.result.failureSource = failureSource;
		this.result.rawOutput = message;

		if (this.timings.start !== null) {
			this.timings.total = elapsedSince(this.timings.start);
		}

		this.cleanup();
		this.sendResult();
	};

	private sendResult = () => {
		const jsonOutput = this.getJsonOutput();

		this.buffer.pushResult(jsonOutput);
		this.resolve(jsonOutput);
	};

	private getJsonOutput (): OutputJson {
		return {
			status: this.result.status,
			...(this.result.status === 'failed' && { failureSource: this.result.failureSource }),
			resolvedAddress: this.result.resolvedAddress || null,
			headers: this.result.headers,
			rawHeaders: this.result.rawHeaders || null,
			rawBody: this.result.rawBody || null,
			rawOutput: this.result.rawOutput,
			truncated: this.result.truncated,
			statusCode: this.result.statusCode || null,
			statusCodeName: this.result.statusCodeName ?? null,
			timings: {
				total: this.timings.total,
				dns: this.timings.dns,
				tcp: this.timings.tcp,
				tls: this.timings.tls,
				firstByte: this.timings.firstByte,
				download: this.timings.download,
			},
			tls: this.result.tls,
		};
	}
}
