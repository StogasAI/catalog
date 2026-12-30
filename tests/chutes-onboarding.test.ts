import { describe, test } from 'bun:test';
import { catalog } from './generated-catalog';
import {
	assertProviderOnboardingContract,
	type ProviderDeploymentContract
} from './provider-onboarding';

const capabilities = {
	functionCalling: true,
	parallelFunctionCalling: false,
	customTools: false,
	toolSearch: false,
	programmaticToolCalling: false,
	asyncTools: false,
	videoRead: false,
	implicitPromptCaching: true,
	explicitPromptCaching: false,
	streaming: true,
	structuredOutputs: true,
	toolChoice: true,
	// Chutes holds no model to tool_choice none.
	toolChoiceNone: false,
	toolResultImages: false,
	toolResultDocuments: false
};
const chuteIds: Record<string, string> = {
	'chutes-affine-i-9b': 'b79ce8ea-7824-5e2e-8483-aa82c6d3ee68',
	'chutes-deepseek-v3.2': '398651e1-5f85-5e50-a513-7c5324e8e839',
	'chutes-deepseek-v4-flash-0731': 'b4d58772-e72b-55d1-9d73-d30dff6d2ed8',
	'chutes-deepseek-v4.1-flash-1017-uncensored-dealignai': 'a32a5431-77d3-5cf2-96d6-0b30b48f9a40',
	'chutes-deepseek-v4.1-flash-1214': '567d2b06-2bd7-5df8-9d45-a4164743116c',
	'chutes-deepseek-v4.1-flash-1214-uncensored-dealignai': '21bde615-9ded-5c1b-8252-1c5eb5bb270a',
	'chutes-ergo': '53acf3b1-e0a0-5a20-940e-a3972b14d68f',
	'chutes-gemma-4-26b-a4b': 'b7b1b4f3-284f-52f6-99c1-65097fab1ad5',
	'chutes-gemma-4-31b': '42ee92ba-a537-5a73-8741-876067750db7',
	'chutes-gemma-4-31b-it-heretic-coder3101': '9643396e-db40-50b0-96ae-af7c26469fa2',
	'chutes-glm-5.1': 'b048fe26-0352-5c46-acf7-335e527e7f3d',
	'chutes-glm-5.2': '08901219-159f-55a7-87cf-9d0d02744668',
	'chutes-glm-5.3-flash-uncensored-dealignai': 'c8fe05ec-7a34-571d-9808-4cd64fc8316e',
	'chutes-glm-5.4': '8d10b640-00e1-509d-bee1-5f24e778d34a',
	'chutes-gpt-oss-120b': '8f3bb827-b9e6-5487-88bc-ee8f0c6f5810',
	'chutes-hy4.1-flash': '9cc337f5-986e-56da-9841-ef2be117bef7',
	'chutes-inkling-2-mini': '05541a55-e5aa-5b4e-baaa-afe391d06f0a',
	'chutes-kimi-k2.6': 'aac09863-35b4-5d9b-9b67-6e6a9d54273a',
	'chutes-kimi-k3': '0bb5d4c2-b5da-587d-b88e-62b4839028ec',
	'chutes-kimi-k3.1-pro': 'fc087156-7968-52d0-9b3c-c441b93d1277',
	'chutes-mistral-nemo-instruct-2407': '35fa4662-e620-5fe1-836f-7852445b7b53',
	'chutes-muse-glimmer-1.5-30b': '9b19afbc-2930-55eb-b919-6d53829f09cf',
	'chutes-qwen3-30b-a3b-instruct-2507': 'dbccddac-c54f-5c07-b045-1ae2f047a046',
	'chutes-qwen3-coder-next': '6320ab82-9e94-5d63-8e38-d136f61dc157',
	'chutes-qwen3-vl-30b-a3b-instruct': '1d870217-49c4-5575-b5c6-90835eb3bcac',
	'chutes-qwen3.5-27b': 'd24fc0ce-25e3-5377-8e8a-af99ee9bb70d',
	'chutes-qwen3.5-397b-a17b': '51a4284a-a5a0-5e44-a9cc-6af5a2abfbcf',
	'chutes-qwen3.6-27b': '7aa5e899-c0ba-5482-af48-d3f31d635c9f',
	'chutes-qwen3.8-27b': '9ecb73cc-909b-5334-9cd8-74985945cff5',
	'chutes-qwen3.8-27b-uncensored-orcarouter': 'efb78c51-998a-5b4b-b9cc-2242b7ae87e9',
	'chutes-qwen4-35b-a3b': 'f4b3e1af-1a2d-5791-b824-9e2432cb6d3e'
};
const gpuCounts: Record<string, number> = {
	'chutes-affine-i-9b': 1,
	'chutes-deepseek-v3.2': 8,
	'chutes-deepseek-v4-flash-0731': 8,
	'chutes-deepseek-v4.1-flash-1017-uncensored-dealignai': 8,
	'chutes-deepseek-v4.1-flash-1214': 8,
	'chutes-deepseek-v4.1-flash-1214-uncensored-dealignai': 8,
	'chutes-ergo': 8,
	'chutes-gemma-4-26b-a4b': 1,
	'chutes-gemma-4-31b': 1,
	'chutes-gemma-4-31b-it-heretic-coder3101': 1,
	'chutes-glm-5.1': 8,
	'chutes-glm-5.2': 8,
	'chutes-glm-5.3-flash-uncensored-dealignai': 8,
	'chutes-glm-5.4': 8,
	'chutes-gpt-oss-120b': 1,
	'chutes-hy4.1-flash': 8,
	'chutes-inkling-2-mini': 1,
	'chutes-kimi-k2.6': 8,
	'chutes-kimi-k3': 8,
	'chutes-kimi-k3.1-pro': 8,
	'chutes-mistral-nemo-instruct-2407': 1,
	'chutes-muse-glimmer-1.5-30b': 1,
	'chutes-qwen3-30b-a3b-instruct-2507': 1,
	'chutes-qwen3-coder-next': 1,
	'chutes-qwen3-vl-30b-a3b-instruct': 1,
	'chutes-qwen3.5-27b': 1,
	'chutes-qwen3.5-397b-a17b': 8,
	'chutes-qwen3.6-27b': 1,
	'chutes-qwen3.8-27b': 1,
	'chutes-qwen3.8-27b-uncensored-orcarouter': 1,
	'chutes-qwen4-35b-a3b': 1
};
// The models on confidential instances that answer a forced tool_choice in text.
const answersForcedChoiceInText = [
	'chutes-glm-5.1',
	'chutes-glm-5.2',
	'chutes-glm-5.3-flash-uncensored-dealignai',
	'chutes-kimi-k3'
];
// Sampling fields that Chutes does not list for some operators.
const withoutPenalties = ['topK', 'frequencyPenalty', 'presencePenalty', 'repetitionPenalty'];
const dataHandling = {
	processingLocation: 'world',
	storageLocation: 'unknown',
	endToEndEncrypted: true,
	retentionDays: null,
	trainingUse: false,
	zeroDataRetention: false,
	tee: true,
	teeVerified: false,
	isolatedPromptCache: false
};
const deployments: ProviderDeploymentContract[] = [
	deployment(
		'chutes-affine-i-9b',
		'affine-i-9b',
		'affine',
		'sn120/SN120-I-9B-TEE',
		262144,
		262144,
		'bf16',
		'0.0306',
		'0.00306',
		'0.1223',
		true,
		['text', 'image'],
		'optional',
		[],
		null,
		{}
	),
	deployment(
		'chutes-qwen3.5-27b',
		'qwen3.5-27b',
		'alibaba',
		'Qwen/Qwen3.5-27B-TEE',
		262144,
		262144,
		'fp8',
		'0.225',
		'0.05625',
		'1.88',
		true,
		['text', 'image', 'video'],
		'optional',
		[],
		null,
		{ contextWindowTokens: 1_010_000 }
	),
	{
		...deployment(
			'chutes-qwen3.5-397b-a17b',
			'qwen3.5-397b-a17b',
			'alibaba',
			'Qwen/Qwen3.5-397B-A17B-TEE',
			262144,
			65536,
			'fp8',
			'0.45',
			'0.045',
			'3',
			true,
			['text', 'image', 'video'],
			'optional',
			[],
			null,
			{ contextWindowTokens: 1_010_000 }
		),
		retirementDate: '2026-12-12'
	},
	deployment(
		'chutes-gemma-4-31b',
		'gemma-4-31b',
		'google',
		'google/gemma-4-31B-turbo-TEE',
		131072,
		65536,
		'fp4',
		'0.095',
		'0.05605',
		'0.29',
		true,
		['text', 'image', 'video'],
		'optional',
		[],
		null,
		{ contextWindowTokens: 262144 }
	),
	{
		...deployment(
			'chutes-gemma-4-26b-a4b',
			'gemma-4-26b-a4b',
			'google',
			'google/gemma-4-26B-A4B-it-TEE',
			262144,
			65536,
			'fp4',
			'0.04',
			'0.0108',
			'0.146',
			true,
			['text', 'image', 'video'],
			'optional',
			[],
			null,
			{}
		),
		// Chutes lists no seed for this chute.
		withoutSampling: ['seed']
	},
	deployment(
		'chutes-glm-5.1',
		'glm-5.1',
		'z-ai',
		'zai-org/GLM-5.1-TEE',
		202752,
		65535,
		'fp8',
		'1.95',
		'0.312',
		'6.2',
		true,
		['text'],
		'optional',
		[],
		null,
		{}
	),
	deployment(
		'chutes-deepseek-v3.2',
		'deepseek-v3.2',
		'deepseek',
		'deepseek-ai/DeepSeek-V3.2-TEE',
		131072,
		65536,
		'fp8',
		'1.42',
		'0.2982',
		'4.7',
		true,
		['text'],
		'optional',
		[],
		null,
		{ maxOutputTokens: 131072 }
	),
	deployment(
		'chutes-glm-5.2',
		'glm-5.2',
		'z-ai',
		'zai-org/GLM-5.2-TEE',
		1048576,
		65535,
		'fp4',
		'1.35',
		'0.135',
		'4.25',
		true,
		['text'],
		'optional',
		['high', 'max'],
		null,
		{ maxOutputTokens: 1048576 }
	),
	{
		...deployment(
			'chutes-glm-5.4',
			'glm-5.4',
			'z-ai',
			'zai-org/GLM-5.4-TEE',
			262144,
			131072,
			'fp4',
			'1.4',
			'0.26',
			'4.4',
			true,
			['text', 'image', 'video'],
			'required',
			['low', 'high', 'max'],
			null,
			{ contextWindowTokens: 1048576 }
		),
		// Z.ai's default is an effort, and no request has shown that efforts work on Chutes.
		reasoningDefault: null,
		reasoningEfforts: []
	},
	deployment(
		'chutes-qwen3.6-27b',
		'qwen3.6-27b',
		'alibaba',
		'Qwen/Qwen3.6-27B-TEE',
		262144,
		65536,
		'fp8',
		'0.31',
		'0.1178',
		'3.04',
		true,
		['text', 'image', 'video'],
		'optional',
		[],
		null,
		{ contextWindowTokens: 1_010_000 }
	),
	deployment(
		'chutes-qwen3.8-27b',
		'qwen3.8-27b',
		'alibaba',
		'Qwen/Qwen3.8-27B-TEE',
		262144,
		65536,
		'fp8',
		'0.075',
		'0.0204',
		'1.56',
		true,
		['text', 'image', 'video'],
		'optional',
		['low', 'medium', 'xhigh'],
		null,
		{ contextWindowTokens: 1_000_000 }
	),
	{
		...deployment(
			'chutes-qwen4-35b-a3b',
			'qwen4-35b-a3b',
			'alibaba',
			'Qwen/Qwen4-35B-A3B-TEE',
			1048576,
			65536,
			'fp4',
			'0.06',
			'0.003',
			'0.37',
			true,
			['text', 'image', 'video'],
			'optional',
			['low', 'high', 'xhigh'],
			null,
			{}
		),
		// Chutes lists no seed for this chute.
		withoutSampling: ['seed']
	},
	{
		...deployment(
			'chutes-kimi-k2.6',
			'kimi-k2.6',
			'moonshot-ai',
			'moonshotai/Kimi-K2.6-TEE',
			262144,
			65535,
			'int4',
			'0.54',
			'0.054',
			'2.28',
			true,
			['text', 'image', 'video'],
			'optional',
			[],
			null,
			{ maxOutputTokens: 262144 }
		),
		retirementDate: '2026-12-12'
	},
	deployment(
		'chutes-kimi-k3',
		'kimi-k3',
		'moonshot-ai',
		'moonshotai/Kimi-K3-TEE',
		1048576,
		65535,
		'mxfp4',
		'2.3',
		'0.17411',
		'12',
		true,
		['text', 'image', 'video'],
		'required',
		['low', 'high', 'max'],
		null,
		{ maxOutputTokens: 1048576 }
	),
	{
		...deployment(
			'chutes-inkling-2-mini',
			'inkling-2-mini',
			'thinking-machines-lab',
			'thinkingmachines/Inkling-2-Mini-TEE',
			262144,
			65536,
			'fp4',
			'0.06',
			'0.02838',
			'0.24',
			true,
			['text', 'image'],
			'required',
			['minimal', 'low', 'medium', 'high', 'max'],
			null,
			{ contextWindowTokens: 1048576 }
		),
		// Chutes lists no seed for this chute.
		withoutSampling: ['seed']
	},
	deployment(
		'chutes-deepseek-v4.1-flash-1214',
		'deepseek-v4.1-flash-1214',
		'deepseek',
		'deepseek-ai/DeepSeek-V4.1-Flash-1214-TEE',
		1048576,
		393216,
		'fp8',
		'0.65',
		'0.0065',
		'3.35',
		true,
		['text', 'image'],
		'optional',
		['low', 'high', 'max'],
		null,
		{}
	),
	deployment(
		'chutes-qwen3-30b-a3b-instruct-2507',
		'qwen3-30b-a3b-instruct-2507',
		'alibaba',
		'Qwen/Qwen3-30B-A3B-Instruct-2507-TEE',
		262144,
		65536,
		'fp4',
		'0.1',
		'0.05',
		'0.32'
	),
	deployment(
		'chutes-qwen3-vl-30b-a3b-instruct',
		'qwen3-vl-30b-a3b-instruct',
		'alibaba',
		'Qwen/Qwen3-VL-30B-A3B-Instruct-TEE',
		262144,
		16384,
		'fp4',
		'0.17',
		'0.085',
		'0.65',
		true,
		['text', 'image', 'video']
	),
	deployment(
		'chutes-qwen3-coder-next',
		'qwen3-coder-next',
		'alibaba',
		'Qwen/Qwen3-Coder-Next-TEE',
		262144,
		65536,
		'fp4',
		'0.11',
		'0.0495',
		'0.8',
		true,
		['text'],
		'unsupported',
		[],
		null,
		{ maxOutputTokens: 262144 }
	),
	deployment(
		'chutes-mistral-nemo-instruct-2407',
		'mistral-nemo-instruct-2407',
		'mistral-ai',
		'mistralai/Mistral-Nemo-Instruct-2407-TEE',
		131072,
		65536,
		'fp8',
		'0.03',
		'0.015',
		'0.03'
	),
	deployment(
		'chutes-hy4.1-flash',
		'hy4.1-flash',
		'tencent',
		'tencent/Hy4.1-Flash-TEE',
		1048576,
		65536,
		'int4',
		'0.6',
		'0.06',
		'2.4',
		true,
		['text', 'image'],
		'optional'
	),
	{
		...deployment(
			'chutes-kimi-k3.1-pro',
			'kimi-k3.1-pro',
			'moonshot-ai',
			'moonshotai/Kimi-K3.1-Pro-TEE',
			1048576,
			65535,
			'mxfp4',
			'2.7',
			'0.27',
			'13.5',
			true,
			['text', 'image', 'video'],
			'required',
			['low', 'high', 'max'],
			null,
			{ maxOutputTokens: 1048576 }
		),
		reasoningEfforts: []
	},
	deployment(
		'chutes-muse-glimmer-1.5-30b',
		'muse-glimmer-1.5-30b',
		'meta',
		'meta/Muse-Glimmer-1.5-30B-TEE',
		1048576,
		65536,
		'fp4',
		'0.3',
		'0.039',
		'1.2',
		true,
		['text', 'image', 'video'],
		'required'
	),
	{
		...deployment(
			'chutes-gpt-oss-120b',
			'gpt-oss-120b',
			'openai',
			'openai/gpt-oss-120b-TEE',
			131072,
			65536,
			'mxfp4',
			'0.12',
			'0.042',
			'0.5',
			true,
			['text'],
			'required',
			['low', 'medium', 'high'],
			null,
			{ maxOutputTokens: 131072 }
		),
		reasoningEfforts: []
	},
	// The models below are other models with their refusals removed by an edit of the weights. Each
	// is a model of the publisher of the edited weights, whose company no source names.
	{
		...deployment(
			'chutes-deepseek-v4.1-flash-1017-uncensored-dealignai',
			'deepseek-v4.1-flash-1017-uncensored-dealignai',
			'dealignai',
			'dealignai/DeepSeek-V4.1-Flash-1017-UNCENSORED-TEE',
			1048576,
			393216,
			'fp8',
			'0.35',
			'0.049',
			'1.4',
			true,
			['text', 'image'],
			'optional',
			['low', 'high', 'max'],
			null,
			{}
		),
		retirementDate: '2026-12-18'
	},
	deployment(
		'chutes-deepseek-v4.1-flash-1214-uncensored-dealignai',
		'deepseek-v4.1-flash-1214-uncensored-dealignai',
		'dealignai',
		'dealignai/DeepSeek-V4.1-Flash-1214-UNCENSORED-TEE',
		1048576,
		393216,
		'fp8',
		'0.55',
		'0.077',
		'1.4',
		true,
		['text', 'image'],
		'optional',
		['low', 'high', 'max'],
		null,
		{}
	),
	deployment(
		'chutes-glm-5.3-flash-uncensored-dealignai',
		'glm-5.3-flash-uncensored-dealignai',
		'dealignai',
		'dealignai/GLM-5.3-Flash-UNCENSORED-TEE',
		1048576,
		131072,
		'fp8',
		'0.7',
		'0.161',
		'2.4',
		true,
		['text', 'image'],
		'required',
		['low', 'high', 'max'],
		null,
		{}
	),
	deployment(
		'chutes-gemma-4-31b-it-heretic-coder3101',
		'gemma-4-31b-it-heretic-coder3101',
		'coder3101',
		'coder3101/gemma-4-31B-it-heretic-TEE',
		131072,
		65536,
		'fp4',
		'0.4',
		'0.2',
		'1.2',
		true,
		['text', 'image', 'video'],
		'optional',
		[],
		null,
		{ contextWindowTokens: 262144 }
	),
	deployment(
		'chutes-qwen3.8-27b-uncensored-orcarouter',
		'qwen3.8-27b-uncensored-orcarouter',
		'orcarouter',
		'orcarouter/Qwen3.8-27B-Uncensored-TEE',
		262144,
		65536,
		'fp8',
		'0.1',
		'0.05',
		'2',
		true,
		['text', 'image', 'video'],
		'optional',
		['low', 'medium', 'xhigh'],
		null,
		{}
	),
	{
		...deployment(
			'chutes-ergo',
			'ergo',
			'amazon',
			'Amazon-FMR/Ergo-TEE',
			1048576,
			131072,
			'mxfp4',
			'1.6',
			'0.0544',
			'5.05',
			true,
			['text'],
			'required',
			['low', 'medium', 'high', 'xhigh', 'max'],
			null,
			{}
		),
		// Ergo always reasons, and an effort changed nothing measurable on Chutes.
		reasoningEfforts: []
	},
	{
		...deployment(
			'chutes-deepseek-v4-flash-0731',
			'deepseek-v4-flash-0731',
			'deepseek',
			'deepseek-ai/DeepSeek-V4-Flash-0731-TEE',
			1048576,
			131072,
			'fp8',
			'0.44',
			'0.044',
			'1.32',
			true,
			['text'],
			'optional',
			['low', 'high', 'max'],
			null,
			{ maxOutputTokens: 393216 }
		),
		retirementDate: '2026-12-12',
		reasoningEfforts: ['high', 'max']
	},
	{
		...standard(
			'chutes-deepseek-v4.1-flash-1017-unknown-hosted',
			'deepseek-v4.1-flash-1017',
			'deepseek',
			'deepseek-ai/DeepSeek-V4.1-Flash-1017',
			'34c7b79d-854b-5e32-981a-774d322062b0',
			{ contextWindowTokens: 1_000_000, maxOutputTokens: 393216 },
			{
				contextWindowTokens: 1048576,
				inputModalities: ['text', 'image'],
				maxOutputTokens: 393216,
				reasoning: 'optional',
				reasoningEfforts: ['low', 'high', 'max']
			},
			['0.2', '0.005', '0.8'],
			{ structuredOutputs: false }
		),
		// Chutes passes the effort to DeepSeek's chat template (capture chutes/deepseek-reasoning-efforts).
		reasoningEfforts: ['low', 'high', 'max']
	},
	{
		...standard(
			'chutes-deepseek-v4-pro-0813-unknown-hosted',
			'deepseek-v4-pro-0813',
			'deepseek',
			'deepseek-ai/DeepSeek-V4-Pro-0813',
			'b990f27b-59b1-526e-adfd-e3ad9ea8920d',
			{ contextWindowTokens: 1_000_000, maxOutputTokens: 393216 },
			{
				contextWindowTokens: 1048576,
				inputModalities: ['text'],
				maxOutputTokens: 393216,
				reasoning: 'optional',
				reasoningEfforts: ['low', 'high', 'max']
			},
			['0.85', '0.12', '2.65']
		),
		// Chutes passes the effort to DeepSeek's chat template (capture chutes/deepseek-reasoning-efforts).
		reasoningEfforts: ['low', 'high', 'max']
	},
	// Chutes does not say which release of either model its operators run.
	{
		...standard(
			'chutes-deepseek-v4-pro-unversioned-unknown-hosted',
			'deepseek-v4-pro-unversioned',
			'deepseek',
			'deepseek-ai/DeepSeek-V4-Pro',
			'8b468869-8755-5298-a09e-80c0e0f72fb5',
			{ contextWindowTokens: 1_000_000, maxOutputTokens: 393216 },
			{ inputModalities: ['text'], maxOutputTokens: 393216, reasoning: 'optional' },
			['1.6', '0.133', '3.2']
		),
		withoutSampling: [...withoutPenalties, 'seed']
	},
	{
		...standard(
			'chutes-deepseek-v4.1-flash-unversioned-unknown-hosted',
			'deepseek-v4.1-flash-unversioned',
			'deepseek',
			'deepseek-ai/DeepSeek-V4.1-Flash',
			'd3c1e4ca-9286-5404-b5a7-bc190593d02b',
			{ contextWindowTokens: 1_000_000, maxOutputTokens: 393216 },
			{ inputModalities: ['text', 'image'], maxOutputTokens: 393216, reasoning: 'optional' },
			['0.2', '0.005', '0.8']
		),
		withoutSampling: [...withoutPenalties, 'seed']
	},
	standard(
		'chutes-glm-5.3-unknown-hosted',
		'glm-5.3',
		'z-ai',
		'zai-org/GLM-5.3',
		'1ebb4c96-21fb-5c6f-b5ab-d4aeaa869603',
		{ contextWindowTokens: 1048576, maxOutputTokens: 131072 },
		{
			inputModalities: ['text'],
			maxOutputTokens: 131072,
			reasoning: 'required',
			reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max']
		},
		['1.225', '0.245', '3.85'],
		{ structuredOutputs: false }
	),
	standard(
		'chutes-glm-5.2-unknown-hosted',
		'glm-5.2',
		'z-ai',
		'zai-org/GLM-5.2-Fast',
		'3200d3cc-6583-535b-b104-1f87c2397698',
		{ contextWindowTokens: 1048576, maxOutputTokens: 131072 },
		{
			inputModalities: ['text'],
			maxOutputTokens: 1048576,
			reasoning: 'optional',
			reasoningEfforts: ['high', 'max']
		},
		['2.45', '0.49', '7.7'],
		{ toolChoice: false }
	),
	standard(
		'chutes-kimi-k2.7-code-unknown-hosted',
		'kimi-k2.7-code',
		'moonshot-ai',
		'moonshotai/Kimi-K2.7-Code',
		'36e54170-0e13-59b7-8aab-8ed348dabd49',
		{ contextWindowTokens: 262144, maxOutputTokens: 16384 },
		{ inputModalities: ['text', 'image', 'video'], maxOutputTokens: 262144, reasoning: 'required' },
		['0.832', '0.167', '3.5'],
		{ toolChoice: false }
	),
	standard(
		'chutes-qwen3.8-2.4t-a95b-unknown-hosted',
		'qwen3.8-2.4t-a95b',
		'alibaba',
		'Qwen/Qwen3.8-2.4T-A95B',
		'd86bda6f-f327-538c-9e23-44f7372e1cb8',
		{ contextWindowTokens: 1_000_000, maxOutputTokens: 131072 },
		{
			contextWindowTokens: 1_010_000,
			inputModalities: ['text'],
			maxOutputTokens: 131072,
			reasoning: 'required'
		},
		['2', '0.25', '6'],
		{ structuredOutputs: false, toolChoice: false }
	),
	standard(
		'chutes-qwen3.8-max-0902-unknown-hosted',
		'qwen3.8-max-0902',
		'alibaba',
		'Qwen/Qwen3.8-Max-0902',
		'cb177979-3b79-5508-bcbe-5e7f3f5cec75',
		{ contextWindowTokens: 1000000, maxInputTokens: 991808, maxOutputTokens: 131072 },
		{ inputModalities: ['text', 'image', 'video'], reasoning: 'optional' },
		['2', '0.25', '6'],
		{ toolChoice: false }
	),
	{
		...standard(
			'chutes-qwen3.8-flash-unknown-hosted',
			'qwen3.8-flash',
			'alibaba',
			'Qwen/Qwen3.8-Flash',
			'e90dc257-7fe9-5e49-bc49-4a6ad93ef535',
			{ contextWindowTokens: 1000000, maxInputTokens: 991808, maxOutputTokens: 131072 },
			{ inputModalities: ['text', 'image', 'video'], reasoning: 'optional' },
			['0.142', '0.0152', '0.446']
		),
		withoutSampling: ['frequencyPenalty']
	},
	{
		...standard(
			'chutes-deepseek-v4.1-flash-1214-unknown-hosted',
			'deepseek-v4.1-flash-1214',
			'deepseek',
			'deepseek-ai/DeepSeek-V4.1-Flash-1214',
			'b79857a9-836d-5783-ae47-e092275373db',
			{ contextWindowTokens: 1_000_000, maxOutputTokens: 393216 },
			{
				contextWindowTokens: 1048576,
				inputModalities: ['text', 'image'],
				maxOutputTokens: 393216,
				reasoning: 'optional',
				reasoningEfforts: ['low', 'high', 'max']
			},
			['0.2', '0.005', '0.8']
		),
		withoutSampling: [...withoutPenalties, 'seed']
	},
	{
		...standard(
			'chutes-deepseek-v4-flash-0731-unknown-hosted',
			'deepseek-v4-flash-0731',
			'deepseek',
			'deepseek-ai/DeepSeek-V4-Flash-0731',
			'7f32ef2d-ae49-5aec-8ca0-de14a76ccb67',
			{ contextWindowTokens: 1_000_000, maxOutputTokens: 393216 },
			{
				contextWindowTokens: 1048576,
				inputModalities: ['text'],
				maxOutputTokens: 393216,
				reasoning: 'optional',
				reasoningEfforts: ['low', 'high', 'max']
			},
			['0.411', '0.041', '1.232'],
			{ structuredOutputs: false }
		),
		withoutSampling: [...withoutPenalties, 'seed']
	},
	{
		...standard(
			'chutes-glm-5.4-unknown-hosted',
			'glm-5.4',
			'z-ai',
			'zai-org/GLM-5.4',
			'baa5d71d-e46a-5001-9b04-2cf713522492',
			{ contextWindowTokens: 1048576, maxOutputTokens: 131072 },
			{
				inputModalities: ['text', 'image', 'video'],
				reasoning: 'required',
				reasoningEfforts: ['low', 'high', 'max']
			},
			['1.307', '0.261', '4.107'],
			{ structuredOutputs: false }
		),
		// Z.ai's default is an effort, and no request has shown that efforts work on Chutes.
		reasoningDefault: null,
		withoutSampling: withoutPenalties
	},
	// Chutes gives the faster version of GLM-5.3 a chute of its own.
	{
		...standard(
			'chutes-glm-5.3-unknown-hosted-fast',
			'glm-5.3',
			'z-ai',
			'zai-org/GLM-5.3-Prime',
			'04105e43-2379-5154-b37e-23f139d407ed',
			{ contextWindowTokens: 1048576, maxOutputTokens: 131072 },
			{
				inputModalities: ['text'],
				maxOutputTokens: 131072,
				reasoning: 'required',
				reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max']
			},
			['1.867', '0.374', '5.867'],
			{ structuredOutputs: false }
		),
		upstream: {
			chuteId: '04105e43-2379-5154-b37e-23f139d407ed',
			model: 'zai-org/GLM-5.3-Prime',
			serviceTier: 'fast'
		},
		withoutSampling: withoutPenalties
	},
	standard(
		'chutes-qwen4-max-unknown-hosted',
		'qwen4-max',
		'alibaba',
		'Qwen/Qwen4-Max',
		'8cadfde4-1604-5e13-a753-8a3941add625',
		{ contextWindowTokens: 1000000, maxInputTokens: 991808, maxOutputTokens: 131072 },
		{
			inputModalities: ['text', 'image', 'video'],
			maxOutputTokens: 131072,
			reasoning: 'optional'
		},
		['1.5', '0.075', '4.5']
	)
];

describe('Chutes provider onboarding contract', () => {
	test('pins the complete model, price, route, and TEE surface', () => {
		assertProviderOnboardingContract(catalog, {
			deployments,
			provider: {
				aliases: [],
				capabilities,
				sampling: [
					'temperature',
					'topP',
					'topK',
					'frequencyPenalty',
					'presencePenalty',
					'repetitionPenalty',
					'seed'
				],
				// Stogas serves Chutes in neither way while its terms forbid it.
				stogasByok: false,
				stogasManaged: false,
				dataHandling,
				companyId: 'chutes',
				headquarteredCountry: 'US',
				id: 'chutes',
				name: 'Chutes',
				websiteUrl: 'https://chutes.ai'
			},
			routes: [
				{
					id: 'chutes-chat-completions-tee',
					endpoint: 'https://api.chutes.ai/e2e/invoke',
					documentFormats: { extensions: [], mediaTypes: [] },
					inputModalities: ['text'],
					interface: 'chat_completions',
					acceptedInterfaces: ['chat_completions', 'responses'],
					supportsCancellation: true,
					note: "Independent network operators supply GPUs. Chutes' evidence does not identify the container image or the model weights that an instance runs. A model on several Hopper GPUs sends data between them over NVLink without encryption, through switches that the evidence does not cover."
				},
				{
					dataHandling: { endToEndEncrypted: false, trainingUse: null, tee: false },
					id: 'chutes-chat-completions',
					endpoint: 'https://llm.chutes.ai/v1/chat/completions',
					documentFormats: { extensions: [], mediaTypes: [] },
					inputModalities: ['text'],
					interface: 'chat_completions',
					acceptedInterfaces: ['chat_completions', 'responses']
				}
			]
		});
	});
});

function deployment(
	id: string,
	modelId: string,
	authorId: string,
	upstreamModel: string,
	contextTokens: number,
	outputTokens: number,
	weightPrecision: string,
	input: string,
	cachedInput: string,
	output: string,
	structuredOutputs = true,
	inputModalities = ['text'],
	modelReasoning: 'optional' | 'required' | 'unsupported' = 'unsupported',
	modelReasoningEfforts: string[] = [],
	modelReasoningMaxTokens: { maximum: number; minimum: number } | null = null,
	modelFacts: { contextWindowTokens?: number; maxOutputTokens?: number } = {}
): ProviderDeploymentContract {
	const chuteId = chuteIds[id];
	const gpuCount = gpuCounts[id];
	return {
		authorId,
		capabilities: {
			...capabilities,
			structuredOutputs,
			toolChoice: !answersForcedChoiceInText.includes(id)
		},
		contextWindowTokens: contextTokens,
		id,
		inputModalities,
		maxOutputTokens: outputTokens,
		modelContextWindowTokens: modelFacts.contextWindowTokens,
		modelId,
		modelMaxOutputTokens: modelFacts.maxOutputTokens,
		modelReasoning,
		modelReasoningEfforts,
		modelReasoningMaxTokens,
		outputModalities: ['text'],
		pricing: {
			cached_input_tokens: { per_1m_tokens: cachedInput },
			input_tokens: { per_1m_tokens: input },
			output_tokens: { per_1m_tokens: output }
		},
		retirementDate: null,
		routeIds: ['chutes-chat-completions-tee'],
		hosting: 'chutes',
		upstream: {
			chuteId,
			gpuCount,
			model: upstreamModel,
			serviceTier: 'standard'
		},
		weightPrecision
	};
}

// A Standard chute: Chutes relays it to an operator that it does not name, so no reasoning
// control reaches it and only the capabilities probed on it apply.
function standard(
	id: string,
	modelId: string,
	authorId: string,
	upstreamModel: string,
	chuteId: string,
	limits: { contextWindowTokens: number; maxInputTokens?: number; maxOutputTokens: number },
	model: {
		contextWindowTokens?: number;
		inputModalities: string[];
		maxOutputTokens?: number;
		reasoning: 'optional' | 'required';
		reasoningEfforts?: string[];
	},
	[input, cachedInput, output]: [string, string, string],
	unsupported: Record<string, false> = {}
): ProviderDeploymentContract {
	return {
		authorId,
		capabilities: { ...capabilities, ...unsupported },
		contextWindowTokens: limits.contextWindowTokens,
		id,
		inputModalities: model.inputModalities,
		maxInputTokens: limits.maxInputTokens,
		maxOutputTokens: limits.maxOutputTokens,
		modelId,
		modelContextWindowTokens: model.contextWindowTokens,
		modelMaxOutputTokens: model.maxOutputTokens,
		modelReasoning: model.reasoning,
		modelReasoningEfforts: model.reasoningEfforts ?? [],
		outputModalities: ['text'],
		pricing: {
			cached_input_tokens: { per_1m_tokens: cachedInput },
			input_tokens: { per_1m_tokens: input },
			output_tokens: { per_1m_tokens: output }
		},
		reasoningEfforts: [],
		retirementDate: null,
		routeIds: ['chutes-chat-completions'],
		hosting: 'unknown',
		upstream: { chuteId, model: upstreamModel, serviceTier: 'standard' }
	};
}
