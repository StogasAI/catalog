FROM golang:1.26.5@sha256:53eeac89074db483fdf0ab3be1df32bf6e47562263d2d0d6baa7f26acb4957dd AS cue
RUN CGO_ENABLED=0 GOBIN=/out go install cuelang.org/go/cmd/cue@v0.16.1

FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS bun

FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git jq python3 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /workspace && chown node:node /workspace
COPY --from=cue /out/cue /usr/local/bin/cue
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
USER node
WORKDIR /workspace
