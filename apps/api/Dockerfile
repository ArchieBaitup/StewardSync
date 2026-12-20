# syntax=docker/dockerfile:1
# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable

FROM base AS build
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/integrations/package.json packages/integrations/
COPY packages/engine/package.json packages/engine/
COPY packages/runtime/package.json packages/runtime/
COPY apps/api/package.json apps/api/
# Optional extra CA (for builds behind a TLS-inspecting proxy):
#   docker build --secret id=extra_ca,src=/path/ca.pem ...
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    corepack install && pnpm install --frozen-lockfile --filter @stewardsync/api...
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter "@stewardsync/api..." build \
 && pnpm deploy --filter @stewardsync/api --prod --legacy /out \
 && cp -r packages/db/prisma packages/db/prisma.config.ts /out/ \
 && cp -r apps/api/dist /out/dist

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out /app
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
