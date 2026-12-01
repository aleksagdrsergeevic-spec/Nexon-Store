FROM node:22-slim

ENV NODE_ENV=production PORT=8080 DATA_DIR=/data

WORKDIR /app

COPY . .

# Проверка синтаксиса на сборке: битый файл не доживёт до контейнера.
# server.js и admin-server.js — CommonJS; остальные скрипты проверяются как модули.
RUN node --check server.js && node --check admin-server.js && node --check telegram-bot.js && node --check admin.js && for file in $(find src -name '*.js'); do cp "$file" /tmp/check.mjs && node --check /tmp/check.mjs || exit 1; done

EXPOSE 8080
VOLUME ["/data"]

CMD ["node", "server.js"]
