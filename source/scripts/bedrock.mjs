/**
 * For each geography of Bedrock's inference profiles but global, the AWS Regions whose calls stay in
 * it, in the order to try them. A call from another Region can add its country: Canada (Central)
 * adds Canada to the US profile, and London the United Kingdom to the EU one.
 */
export const BEDROCK_SOURCE_REGIONS = {
	au: ['ap-southeast-2', 'ap-southeast-4'],
	ca: ['ca-central-1', 'ca-west-1'],
	eu: ['eu-central-1', 'eu-north-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-3'],
	in: ['ap-south-1', 'ap-south-2'],
	jp: ['ap-northeast-1', 'ap-northeast-3'],
	us: ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2'],
	'us-gov': ['us-gov-east-1', 'us-gov-west-1']
};
