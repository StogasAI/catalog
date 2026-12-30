# Stogas Catalog

The models, providers, deployments, prices, and data handling facts that the Stogas gateway routes with and the [model catalog](https://stogas.ai/catalog) shows. The catalog lists the whole market, and each record says whether Stogas serves it.

[Browse the catalog](https://stogas.ai/catalog) · [Format](FORMAT.md) · [Field reference](https://stogas.ai/docs/policies/routing-fields) · [Security](SECURITY.md)

## Repository

| Path              | Contents                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `source/data/`    | The YAML files that people edit, by author and by provider. One file holds every deployment of a model at a provider |
| `source/cue/`     | The schema that every record passes                                                                                  |
| `source/scripts/` | The compiler and the release tools                                                                                   |
| `generated/`      | The compiled catalog, committed so that you can review every change                                                  |
| `editor/`         | A local editor for the records                                                                                       |

## Read the catalog

`generated/catalog.json` is the root. It lists every record and names each part in `generated/catalog.parts/` by SHA-512 and size, so a page that shows one model reads one part. Prices are decimal USD strings, and `null` means unknown. [FORMAT.md](FORMAT.md) describes the files and the other rules, such as inheritance, dated price periods, and retirement.

## Use it in your project

Install the package from this repository with npm, pnpm, Yarn or Bun. It reads the catalog without dependencies:

```sh
npm install @stogas/catalog@github:StogasAI/catalog
```

`pnpm add`, `yarn add` and `bun add` take the same specifier. To pin the data, end it with `#` and a release tag or a full commit hash. Yarn 4 installs from GitHub only after you add `https://github.com/StogasAI/catalog.git` to `approvedGitRepositories` in `.yarnrc.yml`.

```js
import { catalogAt, readGeneratedCatalog } from '@stogas/catalog';

// Every record, with the dated periods that apply now.
const { catalog } = readGeneratedCatalog({ unserved: true });
const { deployments, models } = catalogAt(catalog);

for (const [id, { modelId, pricing }] of Object.entries(deployments)) {
	// `pricing` is null where the provider publishes no price in US dollars.
	if (models[modelId].authorId !== 'anthropic' || !pricing) continue;
	console.log(id, pricing.input_tokens.per_1m_tokens, pricing.output_tokens.per_1m_tokens);
}
```

A compiled deployment states every fact itself, so you resolve no inheritance: its limits, prices, data handling and upstream selector, and for each route its capabilities. Leave out `unserved` to read only what Stogas serves, and pass `at` to read the catalog of another moment.

### Other languages

Read `generated/catalog.json`, then each part that its `parts` list names. This Python example reads them over HTTPS:

```python
import hashlib, json, urllib.request

base = "https://raw.githubusercontent.com/StogasAI/catalog/main/generated"


def read(path):
    with urllib.request.urlopen(f"{base}/{path}") as response:
        return response.read()


catalog = json.loads(read("catalog.json"))
deployments = {}
for part in catalog["parts"]:
    data = read(f"catalog.parts/{part['sha512']}.json")
    # A part's name is its SHA-512, so a changed part fails here.
    assert hashlib.sha512(data).hexdigest() == part["sha512"]
    part = json.loads(data)
    for id, deployment in part["graph"].get("deployments", {}).items():
        # A part holds each fact that deployments share once, in a list that they name by position.
        for record in [deployment, *deployment["routes"].values()]:
            for field in part["facts"].keys() & record.keys():
                record[field] = part["facts"][field][record[field]]
        deployments[id] = deployment
```

Replace `main` with a tag to pin the data, or set `base` to a `file://` URL to read a clone or a Git submodule. For the catalog that Stogas routes with now, request `https://api.stogas.ai/v1/catalog` and each part at `/v1/catalog/parts/{sha512}`. A part's `graph` holds the `models`, `routes` and `deployments` records, and the root's `summaries` holds every author, group and provider. Each `schedule` lists the records that change at a later time, such as when a promotional price ends, which `catalogAt` applies in JavaScript.

## Develop

```sh
bun install --frozen-lockfile
bun run check
bun run editor
```

`check` validates every record against the schema, rebuilds `generated/`, and runs the tests. `bun run check:names` compares the catalog's names with the release before, and CI runs both. `editor` opens the local editor.

## Releases

Each release has a sequence number and a manifest with the source commit, a source digest, and the root's size and SHA-512. GitHub Actions and GitLab.com's hosted runners each build a release from its tag and sign a build proof for the manifest and the root. Stogas approves a catalog only when both proofs name the bytes of its own build, and gateways load only the catalogs that its signed evidence approves.

`bun run build:release` builds a release in a disposable Docker container from a read-only copy of the source.

## License

[Apache-2.0](LICENSE).
