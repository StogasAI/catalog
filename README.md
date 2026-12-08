# Stogas Catalog

The models, providers, deployments, prices, and data handling facts that the Stogas gateway routes with and the [model catalog](https://stogas.ai/catalog) shows. The catalog lists the whole market, and each record says whether Stogas serves it.

[Browse the catalog](https://stogas.ai/catalog) · [Format](FORMAT.md) · [Field reference](https://stogas.ai/docs/policies/routing-fields) · [Security](SECURITY.md)

## Repository

| Path              | Contents                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `source/data/`    | One YAML record for each author, group, model, provider, route, and deployment, and the lists of companies and locations |
| `source/cue/`     | The schema that every record passes                                                                                      |
| `source/scripts/` | The compiler and the release tools                                                                                       |
| `generated/`      | The compiled catalog, committed so that you can review every change                                                      |
| `editor/`         | A local editor for the records                                                                                           |

## Read the catalog

`generated/catalog.json` is the root. It lists every record and names each part in `generated/catalog.parts/` by SHA-256 and size, so a page that shows one model reads one part. Prices are decimal USD strings, and `null` means unknown. [FORMAT.md](FORMAT.md) has the other rules, such as inheritance, dated price periods, and retirement.

## Use it in your project

The catalog is plain JSON, and the package reads it without dependencies. Install it from this repository, at a release tag such as `catalog-v37` when you need fixed data:

```sh
npm install github:StogasAI/catalog
```

```js
import { readGeneratedCatalog } from '@stogas/catalog/generated';
import { catalogAt } from '@stogas/catalog/schedule';

// Every record, with the dated periods that apply now.
const { catalog } = readGeneratedCatalog({ unserved: true });
const { deployments } = catalogAt(catalog);

for (const [id, deployment] of Object.entries(deployments)) {
	if (deployment.modelId !== 'claude-sonnet-5-5') continue;
	const { input_tokens, output_tokens } = deployment.pricing;
	console.log(id, input_tokens.per_mill_tokens, output_tokens.per_mill_tokens);
}
```

A compiled deployment states every fact itself, so you resolve no inheritance: its limits, prices and upstream selector, and for each route its capabilities and data handling. Leave out `unserved` to read only what Stogas serves, and pass `at` to read the catalog of another moment.

In another language, parse `generated/catalog.json`, then each file in `generated/catalog.parts/` that it names. A part's `graph` holds the full `models`, `routes` and `deployments` records, and the root's `summaries` holds every author, group and provider.

## Develop

```sh
bun install --frozen-lockfile
bun run check
bun run editor
```

`check` validates every record against the schema, rebuilds `generated/`, and runs the tests. `bun run check:names` compares the catalog's names with the release before, and CI runs both. `editor` opens the local editor.

## Releases

Each release has a sequence number and a manifest with the source commit, a source digest, and the root's hash. GitHub Actions and GitLab.com's hosted runners each build a release from its tag and sign a build proof for the manifest and the root. Stogas approves a catalog only when both proofs name the bytes of its own build, and gateways load only the catalogs that its signed evidence approves.

`bun run build:release` builds a release in a disposable Docker container from a read-only copy of the source.

## License

[Apache-2.0](LICENSE).
