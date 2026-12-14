# syntax=docker/dockerfile:1

FROM node:24-alpine AS base

# --- Dependências (todas) ---
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# --- Build (compila TypeScript para ./build) ---
FROM base AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# A especificação OpenAPI é extraída das anotações dos controllers (.ts), que não
# existem na imagem final: é gerada aqui e segue no build como swagger.json.
# As variáveis são só para o framework iniciar; nenhuma vai para a imagem.
RUN NODE_ENV=development PORT=3333 HOST=localhost LOG_LEVEL=silent \
    APP_KEY=chave-usada-apenas-durante-o-build JWT_SECRET=nao-usado-no-build \
    npm run docs:gerar
RUN node ace build

# --- Imagem de produção ---
FROM base AS production
ENV NODE_ENV=production
ENV PORT=3333
WORKDIR /app

# Instala apenas as dependências de runtime antes de copiar o build, para
# aproveitar o cache de camadas quando só o código muda.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build --chown=node:node /app/build ./

# Certificados das autoridades do RDS: a conexão com o PostgreSQL exige TLS e
# o serviço valida o certificado do servidor (DB_SSL_CA no ConfigMap).
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/rds/global-bundle.pem
# O --chmod do ADD vale também para a pasta criada (fica sem permissão de
# entrada): liberar a leitura para o usuário node.
RUN chmod 755 /etc/ssl/rds

# Processo sem privilégios (o usuário "node" já existe na imagem oficial).
USER node

EXPOSE 3333

# Healthcheck usa o endpoint /health da própria API (sem depender de curl/wget).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3333)+'/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "bin/server.js"]
