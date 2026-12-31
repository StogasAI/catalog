import type { Edge, Node } from '@xyflow/svelte';
import type { CatalogSummaries } from '../../source/scripts/catalog-files.mjs';

export type NodeType = 'author' | 'group' | 'model' | 'provider' | 'route' | 'deployment';

/**
 * What the graph shows: the root's summary of every record, current and retired alike. It names,
 * dates and links the records, so the graph needs none of the parts that hold them.
 */
export type CatalogGraph = CatalogSummaries;

export type GraphRecord = { type: NodeType; id: string };

/**
 * A path of the graph: a deployment on one of its routes, or the records above another record that
 * no deployment leads to.
 */
export type GraphPath = GraphRecord & { routeId?: string };

/** The nodes and edges of a path. */
export type GraphChain = {
	edgeIds: string[];
	nodeKeys: string[];
};

export type GraphNodeData = {
	label: string;
	type: NodeType;
	id: string;
	subtitle?: string;
	handles?: {
		leftIn?: boolean;
		leftOut?: boolean;
		rightIn?: boolean;
		rightOut?: boolean;
	};
};

export type CatalogFlow = {
	nodes: Node<GraphNodeData>[];
	edges: Edge[];
};
