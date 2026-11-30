FROM node:22-slim

ENV NODE_ENV=production \
    PORT=8080

WORKDIR /app

COPY . .

# Проверка синтаксиса на сборке: битый файл не доживёт до контейнера.
# src/*.js — ES-модули, поэтому проверяются как .mjs; server.js — CommonJS.
RUN node --check server.js \
 && for file in $(find src -name '*.js'); do cp "$file" /tmp/check.mjs && node --check /tmp/check.mjs || exit 1; done

EXPOSE 8080

CMD ["node", "server.js"]
