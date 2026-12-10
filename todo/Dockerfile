FROM node:24-alpine

ENV NODE_ENV=production \
    TODO_DATA_DIR=/data \
    PORT=8099

WORKDIR /app
COPY app /app

EXPOSE 8099
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
