# syntax=docker/dockerfile:1
# Build from the repository root: docker build -f apps/pwsh-worker/Dockerfile .
# Node consumes the job queue; PowerShell 7 runs the fixed scripts in scripts/.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable

FROM base AS build
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/integrations/package.json packages/integrations/
COPY apps/pwsh-worker/package.json apps/pwsh-worker/
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    corepack install && pnpm install --frozen-lockfile --filter @stewardsync/pwsh-worker...
COPY packages/integrations packages/integrations
COPY apps/pwsh-worker apps/pwsh-worker
RUN pnpm --filter "@stewardsync/pwsh-worker..." build \
 && pnpm deploy --filter @stewardsync/pwsh-worker --prod --legacy /out \
 && cp -r apps/pwsh-worker/dist apps/pwsh-worker/scripts /out/

FROM base AS runtime
# PowerShell 7 from Microsoft's Debian 12 package repository.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then sed -i "s|http://|https://|g" /etc/apt/sources.list.d/*; echo "Acquire::https::CAInfo \"/run/secrets/extra_ca\";" > /etc/apt/apt.conf.d/99extra-ca; fi \
 && apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && if [ -f /run/secrets/extra_ca ]; then cp /run/secrets/extra_ca /usr/local/share/ca-certificates/extra.crt && update-ca-certificates; fi \
 && curl -fsSL https://packages.microsoft.com/config/debian/12/packages-microsoft-prod.deb -o /tmp/ms.deb \
 && dpkg -i /tmp/ms.deb && rm /tmp/ms.deb \
 && apt-get update && apt-get install -y --no-install-recommends powershell \
 && rm -rf /var/lib/apt/lists/* /usr/local/share/ca-certificates/extra.crt /etc/apt/apt.conf.d/99extra-ca
# Modules are installed for all users and pinned to a minimum major version.
ARG EXO_MODULE_VERSION=3.0.0
ARG PNP_MODULE_VERSION=3.0.0
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export SSL_CERT_FILE=/run/secrets/extra_ca; fi; \
    pwsh -NoLogo -NoProfile -Command "Set-PSRepository PSGallery -InstallationPolicy Trusted; \
    Install-Module ExchangeOnlineManagement -MinimumVersion $env:EXO_MODULE_VERSION -Scope AllUsers -Force; \
    Install-Module PnP.PowerShell -MinimumVersion $env:PNP_MODULE_VERSION -Scope AllUsers -Force"
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out /app
USER node
CMD ["node", "dist/main.js"]
