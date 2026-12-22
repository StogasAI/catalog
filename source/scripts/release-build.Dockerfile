FROM golang:1.26.5@sha256:53eeac89074db483fdf0ab3be1df32bf6e47562263d2d0d6baa7f26acb4957dd AS cue
RUN CGO_ENABLED=0 GOBIN=/out go install cuelang.org/go/cmd/cue@v0.16.1

FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS bun

FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git jq python3 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir /workspace && chown node:node /workspace
COPY --from=cue /out/cue /usr/local/bin/cue
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
USER node
WORKDIR /workspace
