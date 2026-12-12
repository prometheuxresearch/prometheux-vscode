// The loopback HTTP side of the Cursor MCP server. Each window (extension host) runs its own, on
// a port of its own, and answers only requests that carry the secret it was registered with:
// a window must never serve another window's agent, whose active account may differ, and no other
// local process may run programs on the user's accounts. The secret is in the URL path as well as
// in a bearer header: Cursor's shared MCP process does not send the headers an extension registers,
// so a header-only server got a 401 on every request. No `vscode` import: the unit tests bundle
// this file.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

export interface McpHttpServer {
  /** Carries the secret in its path; the only thing a client needs. */
  url: string;
  port: number;
  /** The same secret as a bearer header, for clients that call the plain `/mcp` path. */
  headers: Record<string, string>;
  close(): Promise<void>;
}

/** Resolves false when `port` is taken (only for a fixed port), true once listening. */
function listen(server: http.Server, port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      if (error.code === "EADDRINUSE" && port !== 0) resolve(false);
      else reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(true);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

function sameSecret(given: string | undefined, expected: Buffer): boolean {
  const value = Buffer.from(given ?? "");
  return value.length === expected.length && timingSafeEqual(value, expected);
}

/** The path's secret (`/mcp/<secret>`), or the bearer header's for the plain `/mcp` path. */
function givenSecret(req: http.IncomingMessage): string | undefined {
  const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  if (path.startsWith("/mcp/")) return path.slice("/mcp/".length);
  if (path !== "/mcp") return undefined;
  return /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
}

/**
 * Serves MCP on 127.0.0.1, one MCP session per `mcp-session-id` so the client can reconnect.
 * `preferredPort` (the port this window had before a reload) keeps the URL stable when it is free;
 * otherwise any free port is used.
 */
export async function startMcpHttpServer(build: () => McpServer, preferredPort?: number): Promise<McpHttpServer> {
  const secret = randomBytes(32).toString("base64url");
  const expected = Buffer.from(secret);
  const transports = new Map<string, StreamableHTTPServerTransport>();

  async function handle(req: http.IncomingMessage, res: http.ServerResponse, raw: string): Promise<void> {
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = undefined;
    }
    const header = req.headers["mcp-session-id"];
    const id = Array.isArray(header) ? header[0] : header;
    const existing = id ? transports.get(id) : undefined;
    if (existing) {
      await existing.handleRequest(req, res, body);
      return;
    }
    if (id || !isInitializeRequest(body)) {
      res.statusCode = 400;
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "No valid session" }, id: null }));
      return;
    }
    const created: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sid: string) => {
        transports.set(sid, created);
      },
    });
    created.onclose = () => {
      if (created.sessionId) transports.delete(created.sessionId);
    };
    await build().connect(created);
    await created.handleRequest(req, res, body);
  }

  const httpServer = http.createServer((req, res) => {
    if (!req.url?.startsWith("/mcp")) {
      res.statusCode = 404;
      res.end();
      return;
    }
    if (!sameSecret(givenSecret(req), expected)) {
      res.statusCode = 401;
      res.end();
      return;
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      handle(req, res, raw).catch(() => {
        if (res.headersSent) return;
        res.statusCode = 500;
        res.end();
      });
    });
  });

  const onPreferred = preferredPort !== undefined && preferredPort > 0 && (await listen(httpServer, preferredPort));
  if (!onPreferred) await listen(httpServer, 0);
  const { port } = httpServer.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/mcp/${secret}`,
    port,
    headers: { Authorization: `Bearer ${secret}` },
    close: async () => {
      await Promise.all([...transports.values()].map((transport) => transport.close()));
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      });
    },
  };
}
