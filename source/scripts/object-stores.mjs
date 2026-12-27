// The buckets that both evidence origins serve catalog files from, through the S3 interface.
import { AwsClient } from 'aws4fetch';
import { CATALOG_CHAINS_LIMIT, CATALOG_ROOT_LIMIT } from './catalog-files.mjs';
import { readBoundedResponseBuffer, readBoundedResponseText } from './http.mjs';
import { sha256 } from './release-format.mjs';

const RETRYABLE_STATUS = new Set([409, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 30_000;
// The root or the file of chain hashes is the largest object.
const MAX_OBJECT_BYTES = Math.max(CATALOG_ROOT_LIMIT, CATALOG_CHAINS_LIMIT);
const MAX_ANSWER_BYTES = 64 * 1024;
const RETENTION_YEARS = 100;

function objectStore({ absent, credentials, name, uploadHeaders, url }) {
	const client = new AwsClient({ ...credentials, retries: 0, service: 's3' });

	async function request(method, key, init) {
		for (let attempt = 1; ; attempt += 1) {
			try {
				// The client's own repeats leave out a lost connection and a conflict of two uploads.
				const response = await client.fetch(`${url}/${key}`, {
					...init,
					method,
					redirect: 'error',
					signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
				});
				if (!RETRYABLE_STATUS.has(response.status) || attempt === MAX_ATTEMPTS) return response;
				await response.body?.cancel();
			} catch (error) {
				if (attempt === MAX_ATTEMPTS) throw error;
			}
			await new Promise((resolve) => setTimeout(resolve, attempt * 100));
		}
	}

	async function refusal(method, key, response) {
		const answer = await readBoundedResponseText(response, MAX_ANSWER_BYTES).catch(() => '');
		const code = /<Code>([A-Za-z0-9]+)<\/Code>/.exec(answer)?.[1];
		return new Error(
			`${name} ${method} ${key} failed (${[response.status, code].filter(Boolean).join(', ')}).`
		);
	}

	return {
		name,

		/** The bytes of an object, or null where there is none. */
		async get(key) {
			const response = await request('GET', key);
			if (absent.includes(response.status)) {
				await response.body?.cancel();
				return null;
			}
			if (!response.ok) throw await refusal('GET', key, response);
			return readBoundedResponseBuffer(response, MAX_OBJECT_BYTES);
		},

		/**
		 * Uploads an object and replaces none. A bucket that already holds one under this key keeps it,
		 * such as after an upload whose answer was lost, so read the object back.
		 */
		async create(key, bytes) {
			const digest = sha256(bytes);
			const response = await request('PUT', key, {
				body: bytes,
				headers: {
					'cache-control': 'public, max-age=31536000, immutable',
					'content-type': 'application/json',
					'if-none-match': '*',
					'x-amz-content-sha256': digest,
					...uploadHeaders?.(digest)
				}
			});
			if (!response.ok && response.status !== 412) throw await refusal('PUT', key, response);
			await response.body?.cancel();
		}
	};
}

/** Amazon S3. `locked` keeps each object from everyone's changes, because a catalog file has none. */
export function s3Store({ locked }) {
	const region = requiredEnvironment('AWS_REGION');
	const url = `https://${requiredEnvironment('AWS_BUCKET')}.s3.${region}.amazonaws.com`;
	if (!/^https:\/\/[a-z0-9-]+\.s3\.[a-z0-9-]+\.amazonaws\.com$/.test(url))
		throw new Error(
			'AWS_BUCKET and AWS_REGION must be names of lowercase letters, digits and dashes.'
		);
	return objectStore({
		// An identity that may not list the bucket gets 403 for an object that is not there.
		absent: [403, 404],
		credentials: {
			accessKeyId: requiredEnvironment('AWS_ACCESS_KEY_ID'),
			secretAccessKey: requiredEnvironment('AWS_SECRET_ACCESS_KEY'),
			region
		},
		name: 'S3',
		// S3 takes a lock only with a checksum of its own kind.
		uploadHeaders: (digest) => ({
			'x-amz-checksum-sha256': Buffer.from(digest, 'hex').toString('base64'),
			'x-amz-sdk-checksum-algorithm': 'SHA256',
			...(locked && {
				'x-amz-object-lock-mode': 'GOVERNANCE',
				'x-amz-object-lock-retain-until-date': retainedUntil().toISOString()
			})
		}),
		url
	});
}

function retainedUntil() {
	const date = new Date();
	date.setUTCFullYear(date.getUTCFullYear() + RETENTION_YEARS);
	return date;
}

/** Cloudflare R2, whose S3 key is an API token: its ID, and the SHA-256 of its value. */
export async function r2Store(bucket) {
	const account = requiredEnvironment('CLOUDFLARE_ACCOUNT_ID');
	const token = requiredEnvironment('CLOUDFLARE_API_TOKEN');
	const url = `https://${account}.r2.cloudflarestorage.com/${bucket}`;
	if (!bucket || !/^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com\/[a-z0-9-]+$/.test(url))
		throw new Error(
			'CLOUDFLARE_ACCOUNT_ID must be 32 hexadecimal digits, and the R2 bucket a name of lowercase letters, digits and dashes.'
		);
	const response = await fetch(
		`https://api.cloudflare.com/client/v4/accounts/${account}/tokens/verify`,
		{
			headers: { authorization: `Bearer ${token}` },
			redirect: 'error',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		}
	);
	const answer = await readBoundedResponseText(response, MAX_ANSWER_BYTES);
	const { result } = response.ok ? JSON.parse(answer) : {};
	if (result?.status !== 'active')
		throw new Error(`Cloudflare did not accept CLOUDFLARE_API_TOKEN (${response.status}).`);
	return objectStore({
		absent: [404],
		credentials: { accessKeyId: result.id, secretAccessKey: sha256(token), region: 'auto' },
		name: 'R2',
		url
	});
}

function requiredEnvironment(name) {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is required.`);
	return value;
}
