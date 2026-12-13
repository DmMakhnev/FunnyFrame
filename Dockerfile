FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json server.mjs ./
COPY lib ./lib
COPY defaults ./defaults
COPY public ./public
COPY scripts ./scripts
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4317 WORKSHOP_DATA=/data
EXPOSE 4317
CMD ["node", "--use-system-ca", "server.mjs"]
