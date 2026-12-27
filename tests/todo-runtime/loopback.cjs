// Supertest normally binds to all interfaces. Supply the same app on a loopback server.
/* eslint-disable @typescript-eslint/no-require-imports */
const app = require("./app");
const server = require("node:http").createServer(app);

beforeAll(
  () =>
    new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    }),
);
afterAll(() => new Promise((resolve) => server.close(resolve)));
module.exports = server;
