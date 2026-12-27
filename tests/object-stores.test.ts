import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { r2Store, s3Store } from '../source/scripts/object-stores.mjs';

const key = `catalog/blobs/sha512/${'a'.repeat(128)}.json`;
const bytes = Buffer.from('{"part":1}');
const environment = {
	AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
	AWS_BUCKET: 'stogas-catalog-test',
	AWS_REGION: 'us-east-1',
	AWS_SECRET_ACCESS_KEY: 'test-secret',
	CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32),
	CLOUDFLARE_API_TOKEN: 'test-token'
};
const before = { fetch: globalThis.fetch, env: { ...process.env } };
const sent: Request[] = [];

beforeEach(() => {
	Object.assign(process.env, environment);
	sent.length = 0;
});

afterEach(() => {
	globalThis.fetch = before.fetch;
	for (const name of Object.keys(environment)) {
		const value = before.env[name];
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
});

type Answer = Response | Error;

/** Answers the requests to a bucket in this order, and Cloudflare's check of the token as `token`. */
function answer(answers: Answer[], token: object = { id: 'token-id', status: 'active' }) {
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		if (new URL(request.url).hostname === 'api.cloudflare.com')
			return Response.json({ success: true, result: token });
		sent.push(request);
		const next = answers.shift();
		if (!next) throw new Error('No answer is left for this request.');
		if (next instanceof Error) throw next;
		return next;
	}) as typeof fetch;
}

const stores = {
	R2: () => r2Store('stogas-catalog-test'),
	S3: async () => s3Store({ locked: false })
};

test('an upload to either store is signed, never replaces a file and is cached for good', async () => {
	const credentials = {
		R2: [
			'token-id',
			'auto',
			'https://' + '0'.repeat(32) + '.r2.cloudflarestorage.com/stogas-catalog-test/'
		],
		S3: [
			'AKIAIOSFODNN7EXAMPLE',
			'us-east-1',
			'https://stogas-catalog-test.s3.us-east-1.amazonaws.com/'
		]
	};
	for (const [name, open] of Object.entries(stores)) {
		answer([new Response()]);
		await (await open()).create(key, bytes);
		const request = sent.pop()!;
		const [id, region, origin] = credentials[name as keyof typeof credentials];
		expect(request.url).toBe(origin + key);
		expect(request.method).toBe('PUT');
		expect(request.redirect).toBe('error');
		expect(Buffer.from(await request.arrayBuffer())).toEqual(bytes);
		expect(request.headers.get('if-none-match')).toBe('*');
		expect(request.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
		expect(request.headers.get('x-amz-content-sha256')).toBe(
			createHash('sha256').update(bytes).digest('hex')
		);
		const authorization = request.headers.get('authorization')!;
		expect(authorization).toStartWith(`AWS4-HMAC-SHA256 Credential=${id}/`);
		expect(authorization).toContain(`/${region}/s3/aws4_request`);
		expect(authorization).toMatch(/SignedHeaders=\S*if-none-match\S*x-amz-content-sha256/);
	}
});

test("production's files are locked for 100 years, and staging's can be removed", async () => {
	const lock = async (locked: boolean) => {
		answer([new Response()]);
		await s3Store({ locked }).create(key, bytes);
		const { headers } = sent.pop()!;
		expect(headers.get('x-amz-checksum-sha256')).toBe(
			createHash('sha256').update(bytes).digest('base64')
		);
		return [
			headers.get('x-amz-object-lock-mode'),
			headers.get('x-amz-object-lock-retain-until-date')?.slice(0, 10)
		];
	};
	const date = new Date();
	date.setUTCFullYear(date.getUTCFullYear() + 100);
	expect(await lock(true)).toEqual(['GOVERNANCE', date.toISOString().slice(0, 10)]);
	expect(await lock(false)).toEqual([null, undefined]);
});

test('a file that is not there is no failure, and any other refusal is one', async () => {
	const error = (status: number, code: string) => () =>
		new Response(`<Error><Code>${code}</Code></Error>`, { status });
	for (const [name, open] of Object.entries(stores)) {
		answer([new Response(bytes), error(404, 'NoSuchKey')(), error(400, 'InvalidRequest')()]);
		const store = await open();
		expect(await store.get(key)).toEqual(bytes);
		expect(await store.get(key)).toBeNull();
		await expect(store.get(key)).rejects.toThrow(
			`${name} GET ${key} failed (400, InvalidRequest).`
		);
	}
	// S3 hides from an identity that cannot list the bucket whether a file is there. R2 does not.
	answer([error(403, 'AccessDenied')()]);
	expect(await (await stores.S3()).get(key)).toBeNull();
	answer([error(403, 'AccessDenied')()]);
	await expect((await stores.R2()).get(key)).rejects.toThrow('failed (403, AccessDenied)');
});

test('a request goes out again after a lost connection, a conflict or a busy server', async () => {
	for (const open of Object.values(stores)) {
		const failures = [new Error('socket closed'), new Response(null, { status: 409 })];
		answer([...failures, new Response()]);
		await (await open()).create(key, bytes);
		expect(await Promise.all(sent.map((request) => request.text()))).toEqual(
			Array(3).fill(bytes.toString())
		);
		sent.length = 0;

		answer([1, 2, 3].map(() => new Response(null, { status: 503 })));
		await expect((await open()).create(key, bytes)).rejects.toThrow('failed (503)');
		answer([1, 2, 3].map(() => new Error('socket closed')));
		await expect((await open()).create(key, bytes)).rejects.toThrow('socket closed');
		// A refusal would only come again.
		sent.length = 0;
		answer([new Response(null, { status: 400 })]);
		await expect((await open()).create(key, bytes)).rejects.toThrow('failed (400)');
		expect(sent).toHaveLength(1);
		sent.length = 0;

		// The first upload arrived although its answer was lost. The reader compares what is there.
		answer([new Error('socket closed'), new Response(null, { status: 412 })]);
		await (await open()).create(key, bytes);
		sent.length = 0;
	}
});

test('credentials go only to the bucket of their own provider', async () => {
	answer([]);
	const refuses = (change: Partial<typeof environment>, open: () => unknown) => {
		Object.assign(process.env, environment, change);
		return expect((async () => open())()).rejects.toThrow('letters, digits and dashes');
	};
	for (const AWS_BUCKET of ['bucket.example@attacker.example', '127.0.0.1', 'attacker.example/'])
		await refuses({ AWS_BUCKET }, stores.S3);
	await refuses({ AWS_REGION: 'us-east-1.example' }, stores.S3);
	await refuses({ CLOUDFLARE_ACCOUNT_ID: 'attacker.example/' }, stores.R2);
	for (const bucket of ['../other', undefined]) await refuses({}, () => r2Store(bucket));
	expect(sent).toEqual([]);
});

test('an R2 token that Cloudflare no longer accepts stops the publication', async () => {
	answer([], { id: 'token-id', status: 'expired' });
	await expect(stores.R2()).rejects.toThrow('did not accept CLOUDFLARE_API_TOKEN (200)');
	globalThis.fetch = (async () => new Response('{}', { status: 401 })) as typeof fetch;
	await expect(stores.R2()).rejects.toThrow('did not accept CLOUDFLARE_API_TOKEN (401)');
	delete process.env.CLOUDFLARE_API_TOKEN;
	await expect(stores.R2()).rejects.toThrow('CLOUDFLARE_API_TOKEN is required.');
});
