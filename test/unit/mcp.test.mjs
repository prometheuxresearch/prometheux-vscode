// Unit tests for src/vadalog/mcpHttp.ts and src/vadalog/toolText.ts (bundled to out/unit/vadalog/ by
// `npm run test:unit`): each window serves MCP on its own port and only to the client holding its
// secret, and every tool answer names the account it ran or was validated on.
import assert from "node:assert/strict";
import * as net from "node:net";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const require = createRequire(import.meta.url);
const { startMcpHttpServer } = require("../../out/unit/vadalog/mcpHttp.js");
const { generationText, runFailedText, runText } = require("../../out/unit/vadalog/toolText.js");

/** A window's MCP server whose one tool says which account the window has active. */
function windowServer(account, preferredPort) {
  return startMcpHttpServer(() => {
    const server = new McpServer({ name: "test", version: "0" });
    server.registerTool("whoami", { description: "The active account" }, async () => ({
      content: [{ type: "text", text: account }],
    }));
    return server;
  }, preferredPort);
}

/** Calls the tool the way Cursor does: with the registered URL only, no headers. */
async function callWhoami(server, url = server.url, headers = {}) {
  const client = new Client({ name: "test-client", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  try {
    const result = await client.callTool({ name: "whoami", arguments: {} });
    return result.content[0].text;
  } finally {
    await client.close();
  }
}

const initialize = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "x", version: "0" } },
});

function post(url, headers = {}) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: initialize,
  });
}

test("two windows get two servers, and each answers with its own window's account", async () => {
  const a = await windowServer("Prometheux A");
  const b = await windowServer("Acme B");
  try {
    assert.notEqual(a.port, b.port);
    assert.equal(await callWhoami(a), "Prometheux A");
    assert.equal(await callWhoami(b), "Acme B");
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});

test("a request without this window's secret is refused", async () => {
  const a = await windowServer("A");
  const b = await windowServer("B");
  const plain = `http://127.0.0.1:${a.port}/mcp`;
  const secretOf = (server) => new URL(server.url).pathname.slice("/mcp/".length);
  try {
    assert.equal((await post(a.url)).status, 200);
    assert.equal((await post(plain)).status, 401);
    assert.equal((await post(`${plain}/wrong`)).status, 401);
    assert.equal((await post(`${plain}/${secretOf(b)}`)).status, 401);
    assert.equal((await post(`${plain}/`)).status, 401);
    assert.equal((await post(plain, { Authorization: "Bearer wrong" })).status, 401);
    assert.equal((await post(plain, b.headers)).status, 401);
    assert.equal((await post(plain, a.headers)).status, 200);
    assert.equal((await post(`http://127.0.0.1:${a.port}/other/${secretOf(a)}`)).status, 404);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});

test("the plain /mcp path with the bearer header still works", async () => {
  const a = await windowServer("A");
  try {
    assert.equal(await callWhoami(a, `http://127.0.0.1:${a.port}/mcp`, a.headers), "A");
  } finally {
    await a.close();
  }
});

test("a reload keeps the port when it is free, and takes another when it is not", async () => {
  const first = await windowServer("A");
  const port = first.port;
  await first.close();
  const reloaded = await windowServer("A", port);
  assert.equal(reloaded.port, port);

  const other = await windowServer("B", port);
  try {
    assert.notEqual(other.port, port);
    assert.equal(await callWhoami(other), "B");
  } finally {
    await Promise.all([reloaded.close(), other.close()]);
  }
});

test("a closed server frees its port", async () => {
  const server = await windowServer("A");
  await server.close();
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(server.port, "127.0.0.1", () => probe.close(resolve));
  });
});

test("every tool answer names the account it ran or was validated on", () => {
  const target = "Acme (Palantir Foundry · acme.example.com)";
  const ran = runText({ resultSet: { existing: [["T-1"]] }, columnNames: { existing: ["tradeId"] } }, target);
  assert.match(ran, /^Ran on Acme \(Palantir Foundry · acme\.example\.com\)\./);
  assert.match(ran, /existing\(T-1\)/);
  assert.equal(runFailedText(new Error("HTTP 500"), target), `Run failed on ${target}: HTTP 500`);

  const generated = { code: "a(1).", response: "", model: "m" };
  assert.match(generationText({ ...generated, valid: true }, target), / — validated on Acme /);
  assert.match(generationText({ ...generated, valid: false, validationError: "bad" }, target), /did not pass validation on Acme .*: bad/);
  assert.doesNotMatch(generationText(generated, target), /Acme/);
  assert.equal(generationText({ code: undefined, response: "" }, target), "No Vadalog program was generated.");
});
