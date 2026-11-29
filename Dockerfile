FROM node:22-alpine

WORKDIR /app

COPY package.json LICENSE README.md ./
COPY datasets ./datasets
COPY mcp ./mcp
COPY examples ./examples

RUN node ./examples/test-mcp.mjs

ENTRYPOINT ["node", "/app/mcp/stackbiomed-mcp-server.mjs"]
