import { expect } from 'chai';
import { Duplex } from 'node:stream';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import * as sinon from 'sinon';
import _ from 'lodash';
import { Socket } from 'socket.io-client';
import { Client } from 'undici';
import { HttpCommand } from '../../../src/command/http-command.js';
import { HttpHandler } from '../../../src/command/handlers/http/undici.js';
import { InternalError } from '../../../src/lib/internal-error.js';
import { hasLoneSurrogate, useSandboxWithFakeTimers } from '../../utils.js';

describe('url builder', () => {
	const buffer = {} as any;

	describe('prefix', () => {
		it('should set http:// prefix (HTTP)', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:80/');
		});

		it('should set https:// prefix (HTTPS)', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTPS',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('https://google.com:443/');
		});

		it('should set https:// prefix (HTTP2)', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP2',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('https://google.com:443/');
		});
	});

	describe('target', () => {
		it('should enclose an IPv6 address in brackets', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: '2606:4700:4700::1111',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 6,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://[2606:4700:4700::1111]:80/');
		});

		it('should not enclose an IPv4 address in brackets', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: '1.1.1.1',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 6,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://1.1.1.1:80/');
		});
	});

	describe('port', () => {
		it('should set custom port', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				port: 1212,
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:1212/');
		});

		it('should set default HTTP port', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:80/');
		});

		it('should set default HTTPS port', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTPS',
				request: {
					method: 'GET',
					path: '/',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('https://google.com:443/');
		});
	});

	describe('path', () => {
		it('should prefix pathname with (/) sign', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: 'abc',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:80/abc');
		});

		it('should append pathname at the end of url (prevent double /)', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/abc',
					query: '',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:80/abc');
		});
	});

	describe('query', () => {
		it('should prefix query with (?) sign', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/',
					query: 'abc=def',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:80/?abc=def');
		});

		it('should append query at the end of url (prevent double ?)', () => {
			const options = {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				protocol: 'HTTP',
				request: {
					method: 'GET',
					path: '/',
					query: '?abc=def',
				},
				inProgressUpdates: false,
				ipVersion: 4,
			};

			const url = new HttpHandler(options, buffer).urlBuilder();

			expect(url).to.equal('http://google.com:80/?abc=def');
		});
	});
});

describe(`.run() method`, () => {
	let sandbox: sinon.SinonSandbox;
	let mockedSocket: sinon.SinonStubbedInstance<Socket>;
	let netConnectStub: sinon.SinonStub;

	const [ major = 0, minor = 0 ] = process.versions.node.split('.').map(Number);
	const supportsZstd = (major === 24 && minor >= 22) || (major === 26 && minor >= 10) || major > 26;
	const expectedEncoding = supportsZstd ? 'gzip, deflate, br, zstd' : 'gzip, deflate, br';

	const mockHttpResponse = (response: string[], options?: {
		address?: string;
		family?: number;
		hostname?: string;
		checkNetConnectOptions?: (options: any) => void;
	}) => {
		let request = '';
		const fakeSocket = new Duplex({
			read () {},
			write (chunk, _encoding, callback) {
				request += chunk.toString();
				callback();
			},
		});
		(fakeSocket as any).remoteAddress = options?.address || '93.184.216.34';

		netConnectStub.callsFake((connectOptions) => {
			options?.checkNetConnectOptions?.(connectOptions);

			process.nextTick(() => {
				fakeSocket.emit('lookup', null, options?.address || '93.184.216.34', options?.family || 4, options?.hostname || 'google.com');
				sandbox.clock.tick(10);
				fakeSocket.emit('connect');
				sandbox.clock.tick(15);

				fakeSocket.push(response.join('\r\n'));
				fakeSocket.push(null);
			});

			return fakeSocket as any;
		});

		return { getRequest: () => request };
	};

	const mockHttpsResponse = (response: string[], options?: { address?: string; host?: string; endResponse?: boolean }) => {
		let request = '';
		const tcpSocket = new Duplex({
			read () {},
			write (chunk, _encoding, callback) {
				request += chunk.toString();
				callback();
			},
		});
		(tcpSocket as any).remoteAddress = options?.address || '93.184.216.34';

		netConnectStub.callsFake((connectOptions) => {
			expect(connectOptions).to.deep.include({ host: options?.host || 'example.com', port: 443 });

			process.nextTick(() => {
				tcpSocket.emit('lookup', null, options?.address || '93.184.216.34', 4, 'example.com');
				sandbox.clock.tick(10);
				tcpSocket.emit('connect');
			});

			return tcpSocket as any;
		});

		const tlsSocket = new Duplex({
			read () {},
			write (chunk, _encoding, callback) {
				request += chunk.toString();
				callback();
			},
		});

		(tlsSocket as any).authorized = true;
		(tlsSocket as any).authorizationError = null;
		(tlsSocket as any).alpnProtocol = 'http/1.1';
		(tlsSocket as any).getProtocol = () => 'TLSv1.3';
		(tlsSocket as any).getCipher = () => ({ name: 'TLS_AES_256_GCM_SHA384' });

		(tlsSocket as any).getPeerCertificate = () => ({
			valid_from: 'Dec 1 00:00:00 2023 GMT',
			valid_to: 'Dec 1 23:59:59 2024 GMT',
			issuer: { C: 'US', O: 'DigiCert Inc', CN: 'DigiCert TLS RSA SHA256 2020 CA1' },
			subject: { CN: 'example.com' },
			subjectaltname: 'DNS:example.com, DNS:www.example.com',
			serialNumber: 'ABC123',
			fingerprint256: 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
			bits: 2048,
			modulus: 'dummy',
			exponent: '0x10001',
			pubkey: Buffer.from('3082010a0282010100', 'hex'),
		});

		const tlsConnectStub = sandbox.stub(tls, 'connect');

		tlsConnectStub.callsFake(() => {
			process.nextTick(() => {
				sandbox.clock.tick(20);
				tlsSocket.emit('secureConnect');
				sandbox.clock.tick(5);
				tlsSocket.push(response.join('\r\n'));

				if (options?.endResponse !== false) {
					tlsSocket.push(null);
				}
			});

			return tlsSocket as any;
		});

		return { getRequest: () => request, tlsConnectStub, tlsSocket };
	};

	beforeEach(() => {
		sandbox = useSandboxWithFakeTimers({ useFakeTimers: { now: 0, shouldAdvanceTime: false } });
		// The shared fake timers leave performance unfaked; use the clock's monotonic time, which setSystemTime() does not move.
		sandbox.stub(performance, 'now').callsFake(() => sandbox.clock.performance.now());

		sandbox.stub(AbortSignal, 'timeout').callsFake((milliseconds) => {
			const controller = new AbortController();
			setTimeout(() => controller.abort(), milliseconds);
			return controller.signal;
		});

		mockedSocket = sandbox.createStubInstance(Socket) as sinon.SinonStubbedInstance<Socket>;
		netConnectStub = sandbox.stub(net, 'connect');
	});

	afterEach(() => {
		sandbox.restore();
	});

	it('should respond with 200', async () => {
		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'test: abc',
			'Content-Length: 6',
			'',
			'200 Ok',
		], {
			checkNetConnectOptions: (options) => {
				expect(options).to.deep.include({ host: 'google.com', port: 80 });
			},
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: true,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/200', query: 'abc=def' },
			ipVersion: 4,
		});

		expect(netConnectStub.calledOnce).to.be.true;

		expect(mock.getRequest()).to.include('GET /200?abc=def HTTP/1.1');
		expect(mock.getRequest()).to.include('host: google.com');
		expect(mock.getRequest()).to.include('connection: close');
		expect(mock.getRequest().split('\r\n')).to.include(`accept-encoding: ${expectedEncoding}`);
		expect(mock.getRequest()).to.include('user-agent: globalping probe (https://github.com/jsdelivr/globalping)');

		expect(mockedSocket.emit.callCount).to.equal(2);

		expect(mockedSocket.emit.firstCall.args).to.deep.equal([ 'probe:measurement:progress', {
			testId: 'test',
			measurementId: 'measurement',
			overwrite: false,
			result: {
				rawHeaders: 'test: abc\nContent-Length: 6',
				rawBody: '200 Ok',
				rawOutput: 'HTTP/1.1 200\ntest: abc\nContent-Length: 6\n\n200 Ok',
			},
		}]);

		expect(mockedSocket.emit.lastCall.args).to.deep.equal([ 'probe:measurement:result', {
			testId: 'test',
			measurementId: 'measurement',
			result: {
				status: 'finished',
				resolvedAddress: '93.184.216.34',
				headers: { 'test': 'abc', 'content-length': '6' },
				rawHeaders: 'test: abc\nContent-Length: 6',
				rawBody: '200 Ok',
				rawOutput: 'HTTP/1.1 200\ntest: abc\nContent-Length: 6\n\n200 Ok',
				truncated: false,
				statusCode: 200,
				statusCodeName: 'OK',
				timings: { total: 25, download: 0, firstByte: 15, dns: 0, tls: null, tcp: 10 },
				tls: null,
			},
		}]);
	});

	it('should preserve and encode request target parts without path normalization', async () => {
		const cases = [
			{
				path: '/a/../b/./%2e%2E/c',
				query: '',
				expected: 'GET /a/../b/./%2E%2E/c HTTP/1.1',
			},
			{
				path: '//a///b\\..\\c',
				query: '',
				expected: 'GET //a///b\\..\\c HTTP/1.1',
			},
			{
				path: '/a?b#c',
				query: '?x=1?y=2#z',
				expected: 'GET /a%3Fb%23c?x=1?y=2%23z HTTP/1.1',
			},
			{
				path: '/café/雪 space/\u0001',
				query: '',
				expected: 'GET /caf%C3%A9/%E9%9B%AA%20space/%01 HTTP/1.1',
			},
			{
				path: '/x/%2f/%GG/%2',
				query: '',
				expected: 'GET /x/%2F/%GG/%2 HTTP/1.1',
			},
		];

		for (const { path, query, expected } of cases) {
			const mock = mockHttpResponse([
				'HTTP/1.1 200 OK',
				'Content-Length: 0',
				'',
				'',
			]);

			await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http' as const,
				timeout: 5,
				target: 'google.com',
				inProgressUpdates: false,
				protocol: 'HTTP',
				request: { method: 'GET', path, query },
				ipVersion: 4,
			});

			expect(mock.getRequest().split('\r\n')[0], path).to.equal(expected);
		}
	});

	it('should handle HEAD request without body', async () => {
		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'Content-Type: text/html',
			'',
			'',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'HEAD', path: '/', query: '' },
			ipVersion: 4,
		});

		expect(mock.getRequest()).to.include('HEAD / HTTP/1.1');
		expect(mock.getRequest()).to.include('host: google.com');
		expect(mock.getRequest()).to.include('connection: close');
		expect(mock.getRequest().split('\r\n')).to.include(`accept-encoding: ${expectedEncoding}`);
		expect(mock.getRequest()).to.include('user-agent: globalping probe (https://github.com/jsdelivr/globalping)');

		expect(mockedSocket.emit.callCount).to.equal(1);
		expect(mockedSocket.emit.firstCall.args[0]).to.equal('probe:measurement:result');

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.statusCode).to.equal(200);
		expect(result.rawBody).to.equal(null);
		expect(result.rawOutput).to.equal('HTTP/1.1 200\nContent-Type: text/html');
	});

	it('should report only the final response after informational headers', async () => {
		mockHttpResponse([
			'HTTP/1.1 103 Early Hints',
			'Link: </style.css>; rel=preload; as=style',
			'',
			'HTTP/1.1 200 OK',
			'Content-Length: 2',
			'',
			'OK',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http',
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.lastCall.args[1].result;
		expect(result.statusCode).to.equal(200);
		expect(result.headers).to.deep.equal({ 'content-length': '2' });
		expect(result.rawHeaders).to.equal('Content-Length: 2');
		expect(result.rawBody).to.equal('OK');
	});

	it('should handle 404 error', async () => {
		mockHttpResponse([
			'HTTP/1.1 404 Not Found',
			'Content-Type: text/plain',
			'Content-Length: 9',
			'',
			'Not Found',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: true,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/notfound', query: '' },
			ipVersion: 4,
		});

		expect(mockedSocket.emit.callCount).to.equal(2);

		const result = mockedSocket.emit.lastCall.args[1].result;

		expect(result.status).to.equal('finished');
		expect(result.statusCode).to.equal(404);
		expect(result.statusCodeName).to.equal('Not Found');
		expect(result.rawBody).to.equal('Not Found');
		expect(result.rawOutput).to.equal('HTTP/1.1 404\nContent-Type: text/plain\nContent-Length: 9\n\nNot Found');
	});

	it('should handle 500 error', async () => {
		mockHttpResponse([
			'HTTP/1.1 500 Internal Server Error',
			'Content-Length: 21',
			'',
			'Internal Server Error',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/error', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('finished');
		expect(result.statusCode).to.equal(500);
		expect(result.statusCodeName).to.equal('Internal Server Error');
	});

	it('should handle specified headers', async () => {
		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'Content-Type: text/html',
			'Content-Length: 5',
			'X-Custom: value',
			'Cache-Control: no-cache',
			'',
			'hello',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: {
				method: 'GET',
				path: '/',
				query: '',
				headers: {
					'X-Custom-Header': 'test-value',
					'X-Another': 'another-value',
					'accept-encoding': 'winrar',
					'user-agent': 'chrome',
					'X-Globalping-Measurement-Id': 'fake',
					'x-globalping-measurement-id': 'another-fake',
				},
			},
			ipVersion: 4,
		});

		expect(mock.getRequest()).to.include('GET / HTTP/1.1');
		expect(mock.getRequest()).to.include('host: google.com');
		expect(mock.getRequest()).to.include('connection: close');
		expect(mock.getRequest()).to.include('accept-encoding: winrar');
		expect(mock.getRequest()).to.include('x-custom-header: test-value');
		expect(mock.getRequest()).to.include('x-another: another-value');
		expect(mock.getRequest()).to.include('user-agent: globalping probe (https://github.com/jsdelivr/globalping)');

		const measurementHeaders = mock.getRequest().split('\r\n').filter(line => /^x-globalping-measurement-id:/i.test(line));
		expect(measurementHeaders).to.deep.equal([ 'x-globalping-measurement-id: measurement' ]);

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.headers).to.deep.equal({
			'content-type': 'text/html',
			'content-length': '5',
			'x-custom': 'value',
			'cache-control': 'no-cache',
		});

		expect(result.rawHeaders).to.include('Content-Type: text/html');
		expect(result.rawHeaders).to.include('X-Custom: value');
	});

	it('should apply managed request headers after normalization', async () => {
		sandbox.stub(_, 'mapKeys').returns({
			'user-agent': 'custom-agent',
			'host': 'header.example.com',
			'connection': 'keep-alive',
		});

		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'Content-Length: 0',
			'',
			'',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: {
				method: 'GET',
				host: 'virtual.example.com',
				path: '/',
				query: '',
			},
			ipVersion: 4,
		});

		const headers = mock.getRequest().split('\r\n').filter(line => /^(user-agent|x-globalping-measurement-id|host|connection):/i.test(line));

		expect(headers).to.have.members([
			'x-globalping-measurement-id: measurement',
			'user-agent: globalping probe (https://github.com/jsdelivr/globalping)',
			'host: virtual.example.com',
			'connection: close',
		]);
	});

	it('should send custom headers', async () => {
		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'',
			'',
		], {
			hostname: 'api.example.com',
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'api.example.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: {
				method: 'GET',
				path: '/api',
				query: '',
				headers: {
					'Authorization': 'Bearer token123',
					'X-Custom-Header': 'custom-value',
				},
			},
			ipVersion: 4,
		});

		const request = mock.getRequest();

		expect(request).to.include('authorization: Bearer token123');
		expect(request).to.include('x-custom-header: custom-value');
	});

	it('should handle custom port', async () => {
		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'',
			'',
		], {
			address: '93.184.216.34',
			hostname: 'api.example.com',
			checkNetConnectOptions: (options) => {
				expect(options.host).to.equal('api.example.com');
				expect(options.port).to.equal(8080);
			},
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'api.example.com',
			port: 8080,
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/api/v1', query: '' },
			ipVersion: 4,
		});

		expect(mock.getRequest()).to.include('GET /api/v1 HTTP/1.1');
		expect(mock.getRequest()).to.include('host: api.example.com');
		expect(mock.getRequest()).to.include('connection: close');
		expect(mock.getRequest().split('\r\n')).to.include(`accept-encoding: ${expectedEncoding}`);
		expect(mock.getRequest()).to.include('user-agent: globalping probe (https://github.com/jsdelivr/globalping)');

		expect(netConnectStub.calledOnce).to.be.true;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.resolvedAddress).to.equal('93.184.216.34');
		expect(result.statusCode).to.equal(200);
	});

	it('should handle OPTIONS request', async () => {
		const mock = mockHttpResponse([
			'HTTP/1.1 200 OK',
			'Allow: GET, HEAD, OPTIONS',
			'',
			'',
		], {
			hostname: 'api.example.com',
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'api.example.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'OPTIONS', path: '/api', query: '' },
			ipVersion: 4,
		});

		expect(mock.getRequest()).to.include('OPTIONS /api HTTP/1.1');

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.statusCode).to.equal(200);
		expect(result.headers['allow']).to.equal('GET, HEAD, OPTIONS');
	});

	it('should handle IPv6 address', async () => {
		mockHttpResponse([
			'HTTP/1.1 200 OK',
			'',
			'',
		], {
			address: '2606:4700:4700::1111',
			family: 6,
			hostname: '2606:4700:4700::1111',
			checkNetConnectOptions: (options) => {
				expect(options.host).to.equal('2606:4700:4700::1111');
				expect(options.family).to.equal(6);
			},
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: '2606:4700:4700::1111',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 6,
		});

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.resolvedAddress).to.equal('2606:4700:4700::1111');
	});

	it('should normalize an IPv6 target before a connection succeeds', async () => {
		const tcpSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				sandbox.clock.tick(10);
				tcpSocket.emit('error', Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' }));
			});

			return tcpSocket as any;
		});

		const result = await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http', timeout: 5, target: '2606:4700:4700:0000:0000:0000:0000:1111', inProgressUpdates: false, protocol: 'HTTP', request: { method: 'GET', path: '/', query: '' }, ipVersion: 6,
		}) as any;

		expect(result.status).to.equal('failed');
		expect(result.resolvedAddress).to.equal('2606:4700:4700::1111');
		expect(result.timings).to.deep.equal({ total: 10, dns: null, tcp: null, tls: null, firstByte: null, download: null });
	});

	it('should handle HTTPS with TLS certificate', async () => {
		const mock = mockHttpsResponse([
			'HTTP/1.1 200 OK',
			'Content-Type: text/html',
			'',
			'',
		], {
			address: '93.184.216.34',
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		expect(netConnectStub.calledOnce).to.be.true;
		expect(mock.tlsConnectStub.calledOnce).to.be.true;
		expect(mock.tlsConnectStub.firstCall.args[0]).to.include({ host: 'example.com', ciphers: `${tls.DEFAULT_CIPHERS}:@SECLEVEL=1` });

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.statusCode).to.equal(200);
		expect(result.resolvedAddress).to.equal('93.184.216.34');

		expect(result.tls).to.deep.equal({
			authorized: true,
			protocol: 'TLSv1.3',
			cipherName: 'TLS_AES_256_GCM_SHA384',
			createdAt: '2023-12-01T00:00:00.000Z',
			expiresAt: '2024-12-01T23:59:59.000Z',
			issuer: {
				C: 'US',
				O: 'DigiCert Inc',
				CN: 'DigiCert TLS RSA SHA256 2020 CA1',
			},
			subject: { CN: 'example.com', alt: 'DNS:example.com, DNS:www.example.com' },
			keyType: 'RSA',
			keyBits: 2048,
			serialNumber: 'AB:C1:23',
			fingerprint256: 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
			publicKey: '30:82:01:0A:02:82:01:01:00',
		});
	});

	it('should join repeated certificate fields', async () => {
		const mock = mockHttpsResponse([
			'HTTP/1.1 200 OK',
			'',
			'',
		]);

		const cert = (mock.tlsSocket as any).getPeerCertificate();

		(mock.tlsSocket as any).getPeerCertificate = () => ({
			...cert,
			issuer: { C: [ 'US', 'DE' ], O: [ 'First Org', 'Second Org' ], CN: [ 'First CA', 'Second CA' ] },
			subject: { CN: [ 'example.com', 'www.example.com' ] },
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		const { tls } = mockedSocket.emit.firstCall.args[1].result;

		expect(tls.issuer).to.deep.equal({ C: 'US, DE', O: 'First Org, Second Org', CN: 'First CA, Second CA' });
		expect(tls.subject).to.deep.equal({ CN: 'example.com, www.example.com', alt: 'DNS:example.com, DNS:www.example.com' });
	});

	it('should check the certificate against the IP for an IP target', async () => {
		const mock = mockHttpsResponse([
			'HTTP/1.1 200 OK',
			'',
			'',
		], {
			host: '93.184.216.34',
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: '93.184.216.34',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		expect(mock.tlsConnectStub.firstCall.args[0]).to.include({ host: '93.184.216.34', servername: undefined });
	});

	it('should fail when HTTP/2 is requested but server does not support it', async () => {
		const tcpSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		(tcpSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				sandbox.clock.tick(5);
				tcpSocket.emit('lookup', null, '93.184.216.34', 4, 'example.com');
				sandbox.clock.tick(10);
				tcpSocket.emit('connect');
			});

			return tcpSocket as any;
		});

		const tlsConnectStub = sandbox.stub(tls, 'connect').callsFake((() => {
			const tlsSocket = new Duplex({
				read () {},
				write (_chunk, _encoding, callback) {
					callback();
				},
			});

			(tlsSocket as any).alpnProtocol = 'http/1.1';

			(tlsSocket as any).destroy = () => {};

			(tlsSocket as any).getPeerCertificate = () => ({});

			process.nextTick(() => {
				sandbox.clock.tick(15);
				tlsSocket.emit('secureConnect');
			});

			return tlsSocket as any;
		}) as any);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTP2',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		expect(tlsConnectStub.calledOnce).to.be.true;

		const lastCall = mockedSocket.emit.lastCall;
		expect(lastCall.args[0]).to.equal('probe:measurement:result');
		const result = lastCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.rawOutput).to.equal('HTTP/2 is not supported by the server.');
		expect(result.resolvedAddress).to.equal('93.184.216.34');
		expect(result.timings).to.deep.equal({ total: 30, dns: 5, tcp: 10, tls: 15, firstByte: null, download: null });
		expect(result.tls).to.equal(null);
	});

	for (const { code, failureSource } of [
		{ code: 'ECONNREFUSED', failureSource: 'target' },
		{ code: 'ENETUNREACH', failureSource: 'target' },
		{ code: 'EADDRNOTAVAIL', failureSource: 'internal' },
	]) {
		it(`should preserve the resolved IP and timings after ${code}`, async () => {
			const tcpSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
			netConnectStub.callsFake(() => {
				process.nextTick(() => {
					sandbox.clock.tick(5);
					tcpSocket.emit('lookup', null, '93.184.216.34', 4, 'example.com');
					sandbox.clock.tick(10);
					tcpSocket.emit('error', Object.assign(new Error(code), { code }));
				});

				return tcpSocket as any;
			});

			const result = await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http',
				timeout: 5,
				target: 'example.com',
				inProgressUpdates: false,
				protocol: 'HTTP',
				request: { method: 'GET', path: '/', query: '' },
				ipVersion: 4,
			}) as any;

			expect(result.status).to.equal('failed');
			expect(result.failureSource).to.equal(failureSource);
			expect(result.resolvedAddress).to.equal('93.184.216.34');
			expect(result.timings).to.deep.equal({ total: 15, dns: 5, tcp: null, tls: null, firstByte: null, download: null });
		});
	}

	it('should preserve the resolved IP and completed timings after a TLS handshake error', async () => {
		const tcpSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
		(tcpSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				sandbox.clock.tick(5);
				tcpSocket.emit('lookup', null, '93.184.216.34', 4, 'example.com');
				sandbox.clock.tick(10);
				tcpSocket.emit('connect');
			});

			return tcpSocket as any;
		});

		const tlsSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
		sandbox.stub(tls, 'connect').callsFake(() => {
			process.nextTick(() => {
				sandbox.clock.tick(15);
				tlsSocket.emit('error', new Error('TLS handshake failed'));
			});

			return tlsSocket as any;
		});

		const result = await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http',
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		}) as any;

		expect(result.status).to.equal('failed');
		expect(result.resolvedAddress).to.equal('93.184.216.34');
		expect(result.timings).to.deep.equal({ total: 30, dns: 5, tcp: 10, tls: null, firstByte: null, download: null });
		expect(result.tls).to.equal(null);
	});

	for (const failure of [ 'reset', 'decompression', 'length mismatch' ]) {
		it(`should preserve response metadata after a response ${failure} error`, async () => {
			const headers = [
				'Content-Length: 10',
				...(failure === 'decompression' ? [ 'Content-Encoding: gzip' ] : []),
				...(failure === 'length mismatch' ? [ 'Connection: close' ] : []),
			];
			const { tlsSocket } = mockHttpsResponse([
				'HTTP/1.1 200 OK',
				...headers,
				'',
				'bad body',
			], { endResponse: failure === 'length mismatch' });

			const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http',
				timeout: 5,
				target: 'example.com',
				inProgressUpdates: false,
				protocol: 'HTTPS',
				request: { method: 'GET', path: '/', query: '' },
				ipVersion: 4,
			});

			if (failure === 'reset') {
				await new Promise(resolve => process.nextTick(resolve));
				await new Promise(resolve => process.nextTick(resolve));
				await new Promise(resolve => process.nextTick(resolve));
				tlsSocket.destroy(Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' }));
			}

			const result = await promise as any;

			expect(result.status).to.equal('failed');
			expect(result.failureSource).to.equal('target');
			expect(result.resolvedAddress).to.equal('93.184.216.34');
			expect(result.timings).to.deep.equal({ total: 35, dns: 0, tcp: 10, tls: 20, firstByte: 5, download: null });

			expect(result.headers).to.deep.equal({
				'content-length': '10',
				...(failure === 'decompression' && { 'content-encoding': 'gzip' }),
				...(failure === 'length mismatch' && { connection: 'close' }),
			});

			expect(result.rawHeaders).to.equal(headers.join('\n'));
			expect(result.rawBody).to.equal(null);

			expect(result.rawOutput).to.equal({
				'reset': 'Connection reset',
				'decompression': 'incorrect header check',
				'length mismatch': 'Response body length does not match content-length header',
			}[failure]);

			expect(result.statusCode).to.equal(200);
			expect(result.statusCodeName).to.equal('OK');
			expect(result.tls).to.include({ protocol: 'TLSv1.3' });
		});
	}

	it('should classify a resolved private target as target', async () => {
		const fakeSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
		netConnectStub.callsFake(() => {
			process.nextTick(() => fakeSocket.emit('lookup', null, '192.168.0.1', 4, 'example.com'));
			return fakeSocket as any;
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http',
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.lastCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.rawOutput).to.equal('Private IP ranges are not allowed.');
		expect(result.resolvedAddress).to.equal(null);
	});

	for (const { failureSource, message } of [
		{ failureSource: 'target' as const, message: 'queryA ENOTFOUND missing.example' },
		{ failureSource: 'resolver' as const, message: 'queryA ETIMEOUT example.com' },
	]) {
		it(`should preserve ${failureSource} lookup failure classification`, async () => {
			const fakeSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
			netConnectStub.callsFake(() => {
				process.nextTick(() => fakeSocket.emit('error', Object.assign(new InternalError(message, true, failureSource), { code: 'EMFILE' })));
				return fakeSocket as any;
			});

			await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http',
				timeout: 5,
				target: 'example.com',
				inProgressUpdates: false,
				protocol: 'HTTP',
				request: { method: 'GET', path: '/', query: '' },
				ipVersion: 4,
			});

			const result = mockedSocket.emit.lastCall.args[1].result;
			expect(result.failureSource).to.equal(failureSource);
			expect(result.rawOutput).to.equal(message);
		});
	}

	for (const { expectedSource, code } of [
		{ expectedSource: 'internal', code: 'EMFILE' },
		{ expectedSource: 'internal', code: 'EAFNOSUPPORT' },
		{ expectedSource: 'internal', code: 'ERR_INVALID_ARG_TYPE' },
		{ expectedSource: 'internal', code: 'ERR_SOCKET_BAD_PORT' },
		{ expectedSource: 'target', code: 'UNRECOGNIZED_FUTURE_CODE' },
	] as const) {
		it(`should classify HTTP error code ${code} as ${expectedSource}`, async () => {
			const error = Object.assign(new Error(code), { code });
			sandbox.stub(Client.prototype, 'dispatch').callsFake(((_options: unknown, handler: { onResponseError: (controller: null, error: Error) => void }) => {
				process.nextTick(() => handler.onResponseError(null, error));
				return true;
			}) as any);

			await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http',
				timeout: 5,
				target: 'example.com',
				inProgressUpdates: false,
				protocol: 'HTTP',
				request: { method: 'GET', path: '/', query: '' },
				ipVersion: 4,
			});

			const result = mockedSocket.emit.lastCall.args[1].result;
			expect(result.failureSource).to.equal(expectedSource);
		});
	}

	const runHttpChunks = async (chunks: Buffer[]) => {
		const pause = sandbox.spy();

		sandbox.stub(Client.prototype, 'dispatch').callsFake((_options, handler) => {
			const controller = { pause } as any;
			handler.onResponseStart!(controller, 200, {});

			for (const chunk of chunks) {
				handler.onResponseData!(controller, chunk);

				if (pause.called) {
					return true;
				}
			}

			handler.onResponseEnd!(controller, {});
			return true;
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http',
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: true,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		return { pause, result: mockedSocket.emit.lastCall.args[1].result };
	};

	it('should preserve a UTF-8 character split across HTTP chunks in progress and the final result', async () => {
		const body = Buffer.from('€uro');
		const { result } = await runHttpChunks([ body.subarray(0, 1), body.subarray(1) ]);

		expect(mockedSocket.emit.callCount).to.equal(2);
		expect(mockedSocket.emit.firstCall.args[1].result.rawBody).to.equal('€uro');
		expect(result.rawBody).to.equal('€uro');
	});

	it('should emit a replacement character when the response ends mid-character', async () => {
		const { result } = await runHttpChunks([ Buffer.from('€').subarray(0, 1) ]);

		expect(mockedSocket.emit.callCount).to.equal(2);
		expect(mockedSocket.emit.firstCall.args[1].result.rawBody).to.equal('\uFFFD');
		expect(result.rawBody).to.equal('\uFFFD');
	});

	it('should preserve a leading UTF-8 byte order mark', async () => {
		const { result } = await runHttpChunks([ Buffer.from('\uFEFFtext') ]);

		expect(result.rawBody).to.equal('\uFEFFtext');
	});

	it('should keep a split UTF-8 character that exactly fits the download limit', async () => {
		const body = Buffer.from('a'.repeat(9999) + '€');
		const { pause, result } = await runHttpChunks([ body.subarray(0, -1), body.subarray(-1) ]);

		expect(pause.called).to.be.false;
		expect(result.rawBody).to.equal(body.toString());
		expect(result.truncated).to.be.false;
	});

	it('should stop immediately when malformed UTF-8 exceeds the download limit', async () => {
		const text = 'a'.repeat(9999);
		const { pause, result } = await runHttpChunks([ Buffer.from(text), Buffer.from([ 0xe0, 0x80 ]) ]);

		expect(pause.calledOnce).to.be.true;
		expect(result.rawBody).to.equal(text + '\uFFFD');
		expect(result.truncated).to.be.true;
	});

	it('should stop immediately when a partial UTF-8 character exceeds the download limit', async () => {
		const text = 'a'.repeat(9999);
		const { pause, result } = await runHttpChunks([ Buffer.from(text), Buffer.from('a€').subarray(0, -1) ]);

		expect(pause.calledOnce).to.be.true;
		expect(result.rawBody).to.equal(text + 'a');
		expect(result.truncated).to.be.true;
	});

	it('should truncate response body when exceeds download limit', async () => {
		const largeBody = 'x'.repeat(15000);

		mockHttpResponse([
			'HTTP/1.1 200 OK',
			'Content-Type: text/plain',
			`Content-Length: ${largeBody.length}`,
			'',
			largeBody,
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/large', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('finished');
		expect(result.statusCode).to.equal(200);
		expect(result.truncated).to.be.true;
		expect(result.rawBody).to.have.lengthOf(10000);
		expect(result.rawBody).to.equal('x'.repeat(10000));
	});

	it('should not split a surrogate pair when truncating the final response body', async () => {
		mockHttpResponse([
			'HTTP/1.1 200 OK',
			'test: abc',
			'',
			'a'.repeat(9999) + '😀',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'cdn.jsdelivr.net',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/npm/jquery', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.lastCall.args[1].result;

		expect(result.rawBody.length).to.equal(9999);
		expect(result.rawOutput.length).to.equal(10023);
		expect(result.truncated).to.equal(true);
		expect(hasLoneSurrogate(result.rawBody)).to.equal(false);
		expect(hasLoneSurrogate(result.rawOutput)).to.equal(false);
		expect(JSON.stringify(result)).not.to.include('\\ud83d');
		expect(JSON.stringify(result)).not.to.include('\\ude00');
	});

	it('should not split a surrogate pair when truncating in-progress response body updates', async () => {
		mockHttpResponse([
			'HTTP/1.1 200 OK',
			'test: abc',
			'',
			'a'.repeat(9999) + '😀',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'cdn.jsdelivr.net',
			inProgressUpdates: true,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/npm/jquery', query: '' },
			ipVersion: 4,
		});

		const progress = mockedSocket.emit.firstCall.args[1].result;
		const result = mockedSocket.emit.lastCall.args[1].result;

		expect(progress.rawBody.length).to.equal(9999);
		expect(progress.rawOutput.length).to.equal(10023);
		expect(result.rawBody.length).to.equal(9999);
		expect(result.rawOutput.length).to.equal(10023);
		expect(result.truncated).to.equal(true);
		expect(hasLoneSurrogate(progress.rawBody)).to.equal(false);
		expect(hasLoneSurrogate(progress.rawOutput)).to.equal(false);
		expect(hasLoneSurrogate(result.rawBody)).to.equal(false);
		expect(hasLoneSurrogate(result.rawOutput)).to.equal(false);
	});

	it('should set truncated=true when response headers exceed the size limit', async () => {
		mockHttpResponse([
			'HTTP/1.1 200 OK',
			`X-Huge: ${'a'.repeat(11_000)}`,
			`X-Normal: ${'b'.repeat(100)}`,
			`X-Normal-2: ${'c'.repeat(100)}`,
			'',
			'body',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.firstCall.args[1].result;
		expect(result.truncated).to.equal(true);
		expect(result.headers['x-huge']).to.match(/\.\.\.\[truncated\]$/);
		expect(result.headers['x-huge'].length).to.equal(9768);
		expect(result.rawHeaders.length).to.equal(10000);
		expect(result.rawOutput.length).to.equal(10_019); // 'HTTP/1.1 200' (12) + '\n' (1) + rawHeaders (10000) + '\n\n' (2) + 'body' (4)
	});

	it('should limit DNS lookup to 40% of the measurement timeout', async () => {
		const fakeSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});

		netConnectStub.returns(fakeSocket as any);

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 15,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/timeout', query: '' },
			ipVersion: 4,
		});

		sandbox.clock.tick(6_001);
		const completedWithinDnsBudget = mockedSocket.emit.called;
		sandbox.clock.tick(9_000);

		await promise;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(completedWithinDnsBudget).to.equal(true);
		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('resolver');
		expect(result.rawOutput).to.equal('The measurement timed out during DNS resolution.');

		expect(result.timings).to.deep.equal({
			total: 6000,
			download: null,
			firstByte: null,
			dns: null,
			tls: null,
			tcp: null,
		});
	});

	it('should format a resolver ETIMEOUT as a DNS resolution timeout', async () => {
		const fakeSocket = new Duplex({ read () {}, write (_chunk, _encoding, callback) { callback(); } });
		netConnectStub.callsFake(() => {
			const error = Object.assign(new InternalError('DNS resolution timed out.', true, 'resolver'), { code: 'ETIMEOUT' });
			process.nextTick(() => fakeSocket.emit('error', error));
			return fakeSocket as any;
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http',
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.lastCall.args[1].result;
		expect(result.failureSource).to.equal('resolver');
		expect(result.rawOutput).to.equal('The measurement timed out during DNS resolution.');
	});

	it('should classify a timeout for an IP target as target', async () => {
		const fakeSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});

		netConnectStub.returns(fakeSocket as any);

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: '93.184.216.34',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/timeout', query: '' },
			ipVersion: 4,
		});

		sandbox.clock.tick(5_001);

		await promise;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.rawOutput).to.equal('Request timed out while establishing the TCP connection.');
		expect(fakeSocket.destroyed).to.be.true;
		expect(result.resolvedAddress).to.equal('93.184.216.34');

		expect(result.timings).to.deep.equal({
			total: 5000,
			download: null,
			firstByte: null,
			dns: null,
			tls: null,
			tcp: null,
		});
	});

	it('should report a timeout during the TLS handshake and preserve completed timings', async () => {
		const tcpSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		(tcpSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				tcpSocket.emit('lookup', null, '93.184.216.34', 4, 'example.com');
				sandbox.clock.tick(10);
				tcpSocket.emit('connect');
			});

			return tcpSocket as any;
		});

		const tlsSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		const onSocketError = sandbox.spy();
		tlsSocket.on('error', onSocketError);
		sandbox.stub(tls, 'connect').returns(tlsSocket as any);

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/timeout', query: '' },
			ipVersion: 4,
		});

		await new Promise(resolve => process.nextTick(resolve));
		sandbox.clock.tick(5_001);

		await promise;
		await new Promise(resolve => process.nextTick(resolve));

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.rawOutput).to.equal('Request timed out during the TLS handshake.');
		expect(tlsSocket.destroyed).to.be.true;
		sinon.assert.calledOnceWithMatch(onSocketError, sinon.match.instanceOf(Error));

		expect(result.timings).to.deep.equal({
			total: 5000,
			download: null,
			firstByte: null,
			dns: 0,
			tls: null,
			tcp: 10,
		});
	});

	it('should use the requested timeout', async () => {
		const fakeSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		(fakeSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				fakeSocket.emit('lookup', null, '93.184.216.34', 4, 'google.com');
				fakeSocket.emit('connect');
			});

			return fakeSocket as any;
		});

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/timeout', query: '' },
			ipVersion: 4,
		});

		await new Promise(resolve => process.nextTick(resolve));
		sandbox.clock.tick(5_001);

		await promise;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.rawOutput).to.equal('Request timed out while waiting for the first response byte.');

		expect(result.timings).to.deep.equal({
			total: 5000,
			download: null,
			firstByte: null,
			dns: 0,
			tls: null,
			tcp: 0,
		});
	});

	it('should preserve first-byte timing on a timeout after informational headers', async () => {
		mockHttpsResponse([
			'HTTP/1.1 103 Early Hints',
			'Link: </style.css>; rel=preload; as=style',
			'',
			'',
		], { endResponse: false });

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http',
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		await new Promise(resolve => process.nextTick(resolve));
		await new Promise(resolve => process.nextTick(resolve));
		sandbox.clock.tick(5_001);

		await promise;

		const result = mockedSocket.emit.lastCall.args[1].result;
		expect(result.rawOutput).to.equal('Request timed out while downloading the response.');
		expect(result.timings.firstByte).to.equal(5);
		expect(result.statusCode).to.equal(null);
		expect(result.headers).to.deep.equal({});
	});

	it('should report a timeout during response download and preserve completed timings', async () => {
		const fakeSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		(fakeSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				fakeSocket.emit('lookup', null, '93.184.216.34', 4, 'google.com');
				sandbox.clock.tick(10);
				fakeSocket.emit('connect');
				sandbox.clock.tick(15);
				fakeSocket.push('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\npart');
			});

			return fakeSocket as any;
		});

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/timeout', query: '' },
			ipVersion: 4,
		});

		await new Promise(resolve => process.nextTick(resolve));
		await new Promise(resolve => process.nextTick(resolve));
		sandbox.clock.tick(5_001);

		await promise;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.rawOutput).to.equal('Request timed out while downloading the response.');

		expect(result.timings).to.deep.equal({
			total: 5000,
			download: null,
			firstByte: 15,
			dns: 0,
			tls: null,
			tcp: 10,
		});
	});

	it('should measure timings with a monotonic clock when the wall clock steps', async () => {
		const fakeSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		(fakeSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				sandbox.clock.tick(5);
				sandbox.clock.setSystemTime(Date.now() - 60_000);
				fakeSocket.emit('lookup', null, '93.184.216.34', 4, 'google.com');
				sandbox.clock.tick(10);
				sandbox.clock.setSystemTime(Date.now() + 16_000);
				fakeSocket.emit('connect');
				sandbox.clock.tick(15);
				sandbox.clock.setSystemTime(Date.now() - 2_000);
				fakeSocket.push('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n');
			});

			return fakeSocket as any;
		});

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		await new Promise(resolve => process.nextTick(resolve));
		await new Promise(resolve => process.nextTick(resolve));
		sandbox.clock.setSystemTime(Date.now() - 47 * 60_000);
		sandbox.clock.tick(20.6);
		fakeSocket.push('ok');
		fakeSocket.push(null);

		await promise;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('finished');

		expect(result.timings).to.deep.equal({
			total: 51,
			download: 21,
			firstByte: 15,
			dns: 5,
			tls: null,
			tcp: 10,
		});
	});

	it('should preserve completed response data while clearing a partial body on timeout', async () => {
		mockHttpsResponse([
			'HTTP/1.1 200 OK',
			'test: abc',
			'Content-Length: 10',
			'',
			'part',
		], { endResponse: false });

		const promise = new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'example.com',
			inProgressUpdates: false,
			protocol: 'HTTPS',
			request: { method: 'GET', path: '/timeout', query: '' },
			ipVersion: 4,
		});

		await new Promise(resolve => process.nextTick(resolve));
		await new Promise(resolve => process.nextTick(resolve));
		await new Promise(resolve => process.nextTick(resolve));
		sandbox.clock.tick(5_001);

		await promise;

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.status).to.equal('failed');
		expect(result.failureSource).to.equal('target');
		expect(result.resolvedAddress).to.equal('93.184.216.34');
		expect(result.headers).to.deep.equal({ 'test': 'abc', 'content-length': '10' });
		expect(result.rawHeaders).to.equal('test: abc\nContent-Length: 10');
		expect(result.rawBody).to.equal(null);
		expect(result.rawOutput).to.equal('Request timed out while downloading the response.');
		expect(result.truncated).to.equal(false);
		expect(result.statusCode).to.equal(200);
		expect(result.statusCodeName).to.equal('OK');

		expect(result.timings).to.deep.equal({
			total: 5000,
			download: null,
			firstByte: 5,
			dns: 0,
			tls: 20,
			tcp: 10,
		});

		expect(result.tls).to.deep.equal({
			authorized: true,
			protocol: 'TLSv1.3',
			cipherName: 'TLS_AES_256_GCM_SHA384',
			createdAt: '2023-12-01T00:00:00.000Z',
			expiresAt: '2024-12-01T23:59:59.000Z',
			issuer: {
				C: 'US',
				O: 'DigiCert Inc',
				CN: 'DigiCert TLS RSA SHA256 2020 CA1',
			},
			subject: { CN: 'example.com', alt: 'DNS:example.com, DNS:www.example.com' },
			keyType: 'RSA',
			keyBits: 2048,
			serialNumber: 'AB:C1:23',
			fingerprint256: 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
			publicKey: '30:82:01:0A:02:82:01:01:00',
		});
	});

	const runCompressedResponse = async (encoding: string, compressedBody: Buffer) => {
		const fakeSocket = new Duplex({
			read () {},
			write (_chunk, _encoding, callback) {
				callback();
			},
		});
		(fakeSocket as any).remoteAddress = '93.184.216.34';

		netConnectStub.callsFake(() => {
			process.nextTick(() => {
				fakeSocket.emit('lookup', null, '93.184.216.34', 4, 'google.com');
				fakeSocket.emit('connect');

				const headers = [
					'HTTP/1.1 200 OK',
					'Content-Type: text/plain',
					`Content-Encoding: ${encoding}`,
					`Content-Length: ${compressedBody.length}`,
					'',
					'',
				].join('\r\n');

				fakeSocket.push(headers);
				fakeSocket.push(compressedBody);
				fakeSocket.push(null);
			});

			return fakeSocket as any;
		});

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: `/${encoding}`, query: '' },
			ipVersion: 4,
		});

		return mockedSocket.emit.lastCall.args[1].result;
	};

	it('should decompress gzip response', async () => {
		const originalText = 'This is a test gzip compressed response body';
		const result = await runCompressedResponse('gzip', zlib.gzipSync(originalText));

		expect(result.status).to.equal('finished');
		expect(result.statusCode).to.equal(200);
		expect(result.headers['content-encoding']).to.equal('gzip');
		expect(result.rawBody).to.equal(originalText);
	});

	it('should preserve UTF-8 characters split across decompressed chunks', async () => {
		// The last three-byte character straddles the 16 KiB gzip output boundary.
		const text = '界'.repeat(5462);
		const result = await runCompressedResponse('gzip', zlib.gzipSync(text));

		expect(result.rawBody).to.equal(text);
		expect(result.truncated).to.be.false;
	});

	it('should truncate a decompressed response at the download limit', async () => {
		const text = '界'.repeat(15000);
		const result = await runCompressedResponse('gzip', zlib.gzipSync(text));

		expect(result.status).to.equal('finished');
		expect(result.rawBody).to.equal(text.slice(0, 10000));
		expect(result.truncated).to.be.true;
	});

	it('should flush incomplete UTF-8 at the end of the body', async () => {
		const body = Buffer.from('a€').subarray(0, -1);
		const result = await runCompressedResponse('gzip', zlib.gzipSync(body));

		expect(result.rawBody).to.equal('a\uFFFD');
	});

	if (supportsZstd) {
		it('should decompress concatenated zstd frames in one chunk', async () => {
			const body = Buffer.concat([ zlib.zstdCompressSync('first'), zlib.zstdCompressSync('second') ]);
			const result = await runCompressedResponse('zstd', body);

			expect(result.status).to.equal('finished');
			expect(result.statusCode).to.equal(200);
			expect(result.headers['content-encoding']).to.equal('zstd');
			expect(result.rawBody).to.equal('firstsecond');
		});

		it('should fail on an incomplete zstd frame', async () => {
			const result = await runCompressedResponse('zstd', zlib.zstdCompressSync('hello').subarray(0, -1));

			expect(result.status).to.equal('failed');
			expect(result.failureSource).to.equal('target');
		});

		it('should accept an 8 MiB zstd window and reject a 16 MiB window', async () => {
			// Single raw block containing "a". The window descriptor is (log2(window size) - 10) * 8.
			const frame = (log: number) => Buffer.from([ 0x28, 0xb5, 0x2f, 0xfd, 0, (log - 10) * 8, 9, 0, 0, 0x61 ]);
			const accepted = await runCompressedResponse('zstd', frame(23));

			expect(accepted.rawBody).to.equal('a');

			const rejected = await runCompressedResponse('zstd', frame(24));

			expect(rejected.status).to.equal('failed');
			expect(rejected.failureSource).to.equal('target');
		});
	} else {
		it('should leave zstd responses undecoded on affected Node versions', async () => {
			const result = await runCompressedResponse('zstd', Buffer.from('raw'));

			expect(result.status).to.equal('finished');
			expect(result.rawBody).to.equal('raw');
		});
	}

	it('should concatenate duplicate headers with comma', async () => {
		mockHttpResponse([
			'HTTP/1.1 200 OK',
			'Access-Control-Expose-Headers: Location',
			'Access-Control-Expose-Headers: X-Version',
			'Set-Cookie: cookie1=value1',
			'Set-Cookie: cookie2=value2',
			'Content-Type: text/plain',
			'',
			'',
		]);

		await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
			type: 'http' as const,
			timeout: 5,
			target: 'google.com',
			inProgressUpdates: false,
			protocol: 'HTTP',
			request: { method: 'GET', path: '/', query: '' },
			ipVersion: 4,
		});

		const result = mockedSocket.emit.firstCall.args[1].result;

		expect(result.headers['access-control-expose-headers']).to.deep.equal([ 'Location', 'X-Version' ]);
		expect(result.rawHeaders).to.include('Access-Control-Expose-Headers: Location');
		expect(result.rawHeaders).to.include('Access-Control-Expose-Headers: X-Version');
		expect(result.headers['set-cookie']).to.deep.equal([ 'cookie1=value1', 'cookie2=value2' ]);
		expect(result.rawHeaders).to.include('Set-Cookie: cookie1=value1');
		expect(result.rawHeaders).to.include('Set-Cookie: cookie2=value2');
	});

	it('should reject private target on validation', async () => {
		try {
			await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http' as const,
				timeout: 5,
				target: '127.0.0.1',
				inProgressUpdates: false,
				protocol: 'HTTP',
				request: { method: 'GET', path: '/', query: '' },
				ipVersion: 4,
			});

			expect.fail('Expected validation error');
		} catch (error: unknown) {
			expect(error).to.be.instanceOf(Error);
			expect((error as Error).message).to.equal('Private IP ranges are not allowed.');
		}
	});

	it('should reject private resolver on validation', async () => {
		try {
			await new HttpCommand().run(mockedSocket as any, 'measurement', 'test', {
				type: 'http' as const,
				timeout: 5,
				target: 'example.com',
				resolver: '127.0.0.1',
				inProgressUpdates: false,
				protocol: 'HTTP',
				request: { method: 'GET', path: '/', query: '' },
				ipVersion: 4,
			});

			expect.fail('Expected validation error');
		} catch (error: unknown) {
			expect(error).to.be.instanceOf(Error);
			expect((error as Error).message).to.equal('Private IP ranges are not allowed.');
		}
	});
});
