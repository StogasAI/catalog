FROM golang:1.27.5@sha256:3e9fdd830830e9c6005d172aefd8a14aa1fd193c9975c6cb244b7810173f6d1a AS cue
RUN CGO_ENABLED=0 GOBIN=/out go install cuelang.org/go/cmd/cue@v0.18.1

FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS bun

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git jq python3 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /workspace && chown node:node /workspace
COPY --from=cue /out/cue /usr/local/bin/cue
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
USER node
WORKDIR /workspace
