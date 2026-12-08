FROM node:24-bookworm-slim

# python + venv: yt-dlp (baixa o vídeo) e ffmpeg embutido (tira as fotos), como no .venv local
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN python3 -m venv .venv && .venv/bin/pip install --no-cache-dir yt-dlp curl_cffi imageio-ffmpeg

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.mjs ./
COPY lib ./lib
COPY admin ./admin
COPY assets ./assets
COPY views ./views
# só o que o checkout usa do modelo (CSS, fontes, imagens); o JS do modelo original não vai para a imagem
COPY template/checkout/css ./template/checkout/css
COPY template/checkout/fonts ./template/checkout/fonts
COPY template/checkout/images ./template/checkout/images
COPY sites ./seed/sites
COPY docker-entrypoint.sh ./

ENV NODE_ENV=production \
    PAGE_TEMPLATE=simple \
    PORT=10000 \
    DATA_DIR=/var/data/data \
    SITES_DIR=/var/data/sites

EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/app/docker-entrypoint.sh"]
