# Booster AI API — multi-stage Docker build
#
# Estrategia pnpm-deploy (ver apps/whatsapp-bot/Dockerfile para rationale):
# `pnpm deploy --prod` produce un árbol auto-contenido en /prod/api con
# flat node_modules — evita el ERR_MODULE_NOT_FOUND cuando pnpm deja
# paquetes sólo bajo node_modules/.pnpm/<pkg>/...
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@latest --activate
WORKDIR /app

# --- deps stage ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json biome.json ./
COPY apps/api/package.json ./apps/api/
COPY packages/config/package.json ./packages/config/
COPY packages/logger/package.json ./packages/logger/
COPY packages/shared-schemas/package.json ./packages/shared-schemas/
# B.8.c — el api ahora depende del cliente Twilio para mandar templates.
COPY packages/whatsapp-client/package.json ./packages/whatsapp-client/
# P2 — apps/api importa @booster-ai/certificate-generator (lifecycle de
#       entrega → emitirCertificadoViaje). El paquete tiene deps externas
#       (@signpdf/*, @google-cloud/kms, @google-cloud/storage, node-forge,
#       pdf-lib) que tsup debe resolver al bundlearlo dentro de dist/main.js
#       (noExternal: /^@booster-ai\//). Sin este COPY, pnpm install no
#       sabe de las deps y esbuild revienta con "Could not resolve".
COPY packages/certificate-generator/package.json ./packages/certificate-generator/
# F4 — apps/api importa @booster-ai/transport-documents (server.ts → rutas +
#       middleware de rate-limit). Bundleado por noExternal /^@booster-ai\//;
#       sus deps nativas/wasm (sharp, @hyzyla/pdfium, zxing-wasm,
#       fast-xml-parser) van como external en tsup.config.ts y deben instalarse
#       acá para que `pnpm deploy --prod` las incluya en el runtime. Sin este
#       COPY, esbuild revienta con "Could not resolve". Igual que el de arriba.
COPY packages/transport-documents/package.json ./packages/transport-documents/
# T10-23 — apps/api importa @booster-ai/eco-routing (detector de congestión y
#       evaluador de alternativas), que a su vez importa carbon-calculator.
#       Sin estos COPY, esbuild no resuelve carbon-calculator desde
#       packages/eco-routing ("Could not resolve"). Igual que los de arriba.
COPY packages/eco-routing/package.json ./packages/eco-routing/
COPY packages/carbon-calculator/package.json ./packages/carbon-calculator/
# Rutas 5a — apps/api importa @booster-ai/route-planner, que ahora importa
#       matching-algorithm. Sin estos COPY, esbuild no resuelve
#       matching-algorithm desde packages/route-planner. Igual que los de arriba.
COPY packages/route-planner/package.json ./packages/route-planner/
COPY packages/matching-algorithm/package.json ./packages/matching-algorithm/
# Informe de combustible — apps/api importa @booster-ai/fuel-report, que usa
#       pdf-lib y las fuentes de certificate-generator. Igual que los de arriba.
COPY packages/fuel-report/package.json ./packages/fuel-report/
RUN pnpm install --frozen-lockfile

# --- build stage ---
FROM deps AS build
COPY . .
RUN pnpm --filter @booster-ai/api build

# --- deploy stage: árbol auto-contenido production-only ---
FROM build AS deploy
RUN pnpm --filter=@booster-ai/api --prod deploy /prod/api --legacy

# --- runtime stage ---
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S booster && adduser -S booster -G booster
# /prod/api incluye package.json + flat node_modules (sin .pnpm symlinks).
COPY --from=deploy --chown=booster:booster /prod/api ./
# dist/ está en .gitignore → pnpm deploy no lo copia. Lo traemos desde build.
COPY --from=build --chown=booster:booster /app/apps/api/dist ./dist
# Migraciones Drizzle — aplicadas al startup por src/db/migrator.ts.
COPY --from=build --chown=booster:booster /app/apps/api/drizzle ./drizzle
USER booster
EXPOSE 8080
# Trivy IaC AVD-DS-0026: HEALTHCHECK requerido (#7).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:8080/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
# --import carga la instrumentación OTel ANTES de main (ESM; spec feat-otel-bootstrap)
CMD ["node", "--import", "./dist/instrumentation.js", "dist/main.js"]
