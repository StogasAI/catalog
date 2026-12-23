#!/usr/bin/env bash
# GitLab's rebuild of a release tag, which .gitlab-ci.yml runs with only the variables it names:
# compile the catalog from its records, require the committed catalog to equal it, and sign a build
# proof for the manifest and the root. The compiler needs only Node and CUE, so the job installs no
# packages.
set -euo pipefail
test "$(git rev-parse HEAD)" = "$CI_COMMIT_SHA"
test -z "$(git status --porcelain)"

fetch() {
  curl --fail --location --silent --show-error --retry 5 --retry-all-errors --output "$1" "$2"
  echo "$3  $1" | sha256sum --check --strict -
}
fetch /tmp/cue.tar.gz \
  https://github.com/cue-lang/cue/releases/download/v0.18.1/cue_v0.18.1_linux_amd64.tar.gz \
  94ea726212617b7bcfaca76d93f4750828c5f4998e52f787d04f14ac159dde39
tar --extract --gzip --file /tmp/cue.tar.gz --directory /usr/local/bin cue
fetch /usr/local/bin/cosign \
  https://github.com/sigstore/cosign/releases/download/v3.1.7/cosign-linux-amd64 \
  51c91de4d1a42872db0067b48518175e8cb08f6c1d53c21bdc8cb1c552f53afe
chmod 755 /usr/local/bin/cosign

node source/scripts/build.mjs --check
node source/scripts/create-proposal.mjs "${CI_COMMIT_TAG#catalog-v}" release-proposal
node source/scripts/provenance.mjs release-proposal > /tmp/statement.json
# Cosign signs with a Fulcio certificate for the job's ID token and logs the proof in the Rekor v2
# log that Sigstore's TUF repository names, with a timestamp that dates the entry. Verifiers accept
# GitLab's proof only from Rekor v2, whose every entry can be read, so no proof made in the
# project's name can go unseen.
cosign signing-config create --with-default-rekor-v2 --out /tmp/signing-config.json
cosign attest-blob --signing-config /tmp/signing-config.json --statement /tmp/statement.json \
  --bundle gitlab-attestation.jsonl --yes
