// Unit tests for src/vadalog/service.ts (bundled to out/unit/vadalog/ by `npm run test:unit`):
// the request carries the chosen model and the service key only when given, and a refused
// request explains itself (the service's reason, the models on offer, where to set a key).
import assert from "node:assert/strict";
import * as http from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { extractCode, listServiceModels, requestVadalog, serviceErrorMessage } = require("../../out/unit/vadalog/service.js");

const KEY = `pxv_0123abcd_${"a".repeat(43)}`;

/** A fake Vadalog service that records each request and answers with `reply(req, body)`. */
async function fakeService(reply) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : undefined;
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: parsed });
      const [status, payload] = reply(req, parsed);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  return { url, requests, close: () => new Promise((resolve) => server.close(resolve)) };
}

const PROGRAM = "```vadalog\np(1).\n@output(\"p\").\n```";

test("without a model or key the request is the same as before", async () => {
  const service = await fakeService(() => [200, { response: PROGRAM, metadata: { model: "claude-haiku-5-5", model_id: "anthropic:claude-haiku-5-5" } }]);
  try {
    const answer = await requestVadalog(service.url, "reachability", { context: "edge(1,2)." });
    assert.deepEqual(answer, { code: 'p(1).\n@output("p").', response: PROGRAM, model: "anthropic:claude-haiku-5-5" });
    const [request] = service.requests;
    assert.equal(request.url, "/api/vadalog");
    assert.deepEqual(request.body, { query: "reachability", context: "edge(1,2)." });
    assert.equal(request.headers.authorization, undefined);
  } finally {
    await service.close();
  }
});

test("a chosen model and a key are sent", async () => {
  const service = await fakeService(() => [200, { response: PROGRAM, metadata: { model: "gpt-5" } }]);
  try {
    const answer = await requestVadalog(service.url, "q", { model: " azure:gpt-5 ", key: KEY });
    assert.equal(answer.model, "gpt-5");
    assert.equal(service.requests[0].body.model, "azure:gpt-5");
    assert.equal(service.requests[0].headers.authorization, `Bearer ${KEY}`);
  } finally {
    await service.close();
  }
});

test("a refused request explains itself and never echoes the key", async () => {
  const service = await fakeService((req, body) => (body?.model === "nope"
    ? [400, { error: "Unknown model", details: 'Model "nope" is not offered.', available_models: ["anthropic:claude-haiku-5-5"] }]
    : [401, { error: "Unauthorized", details: "Model azure:gpt-5 needs a Prometheux service key." }]));
  try {
    await assert.rejects(requestVadalog(service.url, "q", { model: "azure:gpt-5", key: KEY, keyHint: "Set the key." }), (error) => {
      assert.equal(error.message, "Vadalog assistant failed (HTTP 401): Model azure:gpt-5 needs a Prometheux service key. Set the key.");
      assert.ok(!error.message.includes(KEY));
      return true;
    });
    await assert.rejects(requestVadalog(service.url, "q", { model: "nope", keyHint: "Set the key." }), {
      message: 'Vadalog assistant failed (HTTP 400): Model "nope" is not offered. Available models: anthropic:claude-haiku-5-5.',
    });
  } finally {
    await service.close();
  }
});

test("listServiceModels sends the key, so requires_key reflects it", async () => {
  const service = await fakeService((req) => [200, {
    default: "anthropic:claude-haiku-5-5",
    models: [{ id: "anthropic:claude-haiku-5-5", requires_key: false }, { id: "azure:gpt-5", requires_key: !req.headers.authorization }],
  }]);
  try {
    assert.equal((await listServiceModels(service.url)).models[1].requires_key, true);
    assert.equal((await listServiceModels(service.url, KEY)).models[1].requires_key, false);
    assert.equal(service.requests[1].url, "/api/models");
  } finally {
    await service.close();
  }
});

test("helpers: unclosed code fences and non-JSON errors", () => {
  assert.equal(extractCode("intro\n```vadalog\np(1).\n"), "p(1).");
  assert.equal(extractCode("no code"), undefined);
  assert.equal(serviceErrorMessage(502, "<html>Bad gateway</html>"), "Vadalog assistant failed (HTTP 502): <html>Bad gateway</html>");
});
