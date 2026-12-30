// A chain is one executable path from author to provider. Each fact appears once, on the node
// whose value applies to the path. The deployment holds what it serves on the route, which the
// compiler resolved from the model, the route and the deployment's own facts, so the model and
// the route keep only what the deployment does not state. A route's retirement date is its own:
// the deployment's date covers all its routes, so the route keeps an earlier date of its own, and
// so are the notes of the two. Group membership, the model's efforts for each interface, its
// successors, the models made from it and the account options that do not reach the record are not
// facts of the path, so a new model or option elsewhere keeps the hash. Nor are the other routes
// that an option covers and what the root derives for it from the other deployments that it
// reaches: its retirement date and whether Stogas serves any of them.
export function catalogChain(graph, deploymentId, routeId) {
	const { routes, ...deployment } = requireNode(graph.deployments, deploymentId);
	const served = { ...deployment, ...requireNode(routes, routeId) };
	const {
		derivedModelIds: _derived,
		groupIds: _groups,
		reasoningEffortsByInterface: _efforts,
		successorIds: _successors,
		...model
	} = requireNode(graph.models, deployment.modelId);
	const route = requireNode(graph.routes, routeId);
	const { accountOptions, ...provider } = requireNode(graph.providers, route.providerId);
	return {
		author: { id: model.authorId, data: requireNode(graph.authors, model.authorId) },
		model: { id: deployment.modelId, data: unstated(model, served) },
		deployment: { id: deploymentId, data: served },
		route: {
			id: routeId,
			data: {
				...unstated(route, served),
				...(Object.hasOwn(route, 'retirementDate') && { retirementDate: route.retirementDate }),
				...(Object.hasOwn(route, 'note') && { note: route.note })
			}
		},
		provider: {
			id: route.providerId,
			data: {
				...provider,
				accountOptions: accountOptions
					.filter(
						(option) => option.routes.includes(routeId) && served.accountOptions.includes(option.id)
					)
					.map(({ routes: _routes, retirementDate: _date, stogasByok: _byok, ...option }) => option)
			}
		}
	};
}

function unstated(record, served) {
	return Object.fromEntries(Object.entries(record).filter(([key]) => !Object.hasOwn(served, key)));
}

function requireNode(nodes, id) {
	const value = nodes && Object.hasOwn(nodes, id) ? nodes[id] : undefined;
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(`Resolved catalog chain references missing node ${id}`);
	}
	return value;
}
