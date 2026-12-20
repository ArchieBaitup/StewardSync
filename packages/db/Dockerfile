# syntax=docker/dockerfile:1
# One-shot migration runner. Build from the repository root.
FROM node:22-bookworm-slim
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/db/package.json packages/db/
# Optional extra CA (for builds behind a TLS-inspecting proxy):
#   docker build --secret id=extra_ca,src=/path/ca.pem ...
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    corepack install && pnpm install --frozen-lockfile --filter @stewardsync/db
COPY packages/db packages/db
WORKDIR /repo/packages/db
USER node
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]
