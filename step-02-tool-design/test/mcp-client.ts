import { env, exports as workerExports } from "cloudflare:workers";

// The server speaks the MCP 2026-07-28 revision. A modern request proves which
// revision it speaks in two places: the MCP-Protocol-Version header and the
// per-request `_meta` envelope. The server rejects the request when the two
// disagree, so the helper sends both from one constant.
export const PROTOCOL_VERSION = "2026-07-28";

export const MCP_URL = "http://localhost/mcp";

// The shape of the Worker's default export as this test needs it. The module
// export is reached through `cloudflare:workers`, so the tests call the real
// `fetch` handler that Cloudflare would call in production.
type WorkerExport = {
  fetch(
    input: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
    },
  ): Promise<Response>;
};

const worker = (workerExports as Record<string, WorkerExport>).default;

export type ToolCallResult = {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
};

export type AdvertisedTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: { type?: string; properties?: Record<string, unknown> };
  outputSchema?: { type?: string; properties?: Record<string, unknown> };
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
};

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
};

// Every request needs its own JSON-RPC id so responses cannot be confused.
let nextRequestId = 1;

function buildRequest(method: string, params: Record<string, unknown>) {
  const id = nextRequestId++;

  const message = {
    jsonrpc: "2.0",
    id,
    method,
    params: {
      // The 2026-07-28 envelope. The SDK requires both reserved keys on every
      // request: the protocol revision and the client capabilities object.
      _meta: {
        "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
      ...params,
    },
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    // A real HTTP request always carries Host; the MCP handler's DNS-rebinding
    // guard checks it. A direct in-process call does not add one, so the test
    // supplies it, as a client over the network would.
    Host: "localhost",
    // Accepting both lets the server answer with plain JSON or an SSE stream.
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL_VERSION,
    // The spec mirrors the body's method and the tool name into headers so
    // intermediaries can route a call without reading the JSON body.
    "Mcp-Method": method,
  };

  if (method === "tools/call" && typeof params.name === "string") {
    headers["Mcp-Name"] = params.name;
  }

  return { id, headers, body: JSON.stringify(message) };
}

// The server may answer either as one JSON document or as a Server-Sent Events
// stream whose `data:` lines each hold one JSON-RPC message. Both are valid on
// the Streamable HTTP transport, so the helper accepts both.
function parseJsonRpcMessages(
  raw: string,
  contentType: string,
  label: string,
): JsonRpcMessage[] {
  const isSse = contentType.toLowerCase().includes("text/event-stream");

  if (isSse) {
    const messages: JsonRpcMessage[] = [];

    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;

      const payload = line.slice("data:".length).trim();
      if (payload === "" || payload === "[DONE]") continue;

      try {
        messages.push(JSON.parse(payload) as JsonRpcMessage);
      } catch {
        // A non-JSON data line is not a JSON-RPC message; keep reading.
      }
    }

    if (messages.length === 0) {
      throw new Error(
        `${label}: the SSE response contained no JSON data event.\n  body: ${raw}`,
      );
    }

    return messages;
  }

  try {
    return [JSON.parse(raw) as JsonRpcMessage];
  } catch {
    throw new Error(
      `${label}: expected JSON but the server answered with content-type ` +
        `"${contentType || "none"}".\n  body: ${raw}`,
    );
  }
}

async function send(method: string, params: Record<string, unknown>) {
  const { id, headers, body } = buildRequest(method, params);
  const response = await worker.fetch(MCP_URL, {
    method: "POST",
    headers,
    body,
  });
  const raw = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const messages = parseJsonRpcMessages(raw, contentType, `${method} #${id}`);
  const message =
    messages.find((entry) => entry.id === id) ?? messages.at(-1);

  if (message === undefined) {
    throw new Error(`${method} #${id}: no JSON-RPC message in the response.`);
  }

  return { id, status: response.status, raw, message };
}

export async function callTool(
  name: string,
  args: Record<string, unknown> = {},
) {
  const { id, status, raw, message } = await send("tools/call", {
    name,
    arguments: args,
  });

  return {
    id,
    status,
    raw,
    error: message.error,
    result: message.result as ToolCallResult | undefined,
  };
}

export async function listTools(): Promise<AdvertisedTool[]> {
  const { message } = await send("tools/list", {});

  if (message.error) {
    throw new Error(`tools/list failed: ${message.error.message}`);
  }

  const result = message.result as { tools?: AdvertisedTool[] } | undefined;
  return result?.tools ?? [];
}

// Joins every text block into one string, which is what a host would show.
export function toolText(result: ToolCallResult | undefined): string {
  return (result?.content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

// Test-only cleanup. It talks to KV directly so a broken tool cannot leak
// state into the next test, and it deletes in small batches to keep the
// operation count per request modest.
export async function deleteAllNotes(): Promise<void> {
  let cursor: string | undefined;

  do {
    const page = await env.NOTES.list({ prefix: "note:", cursor });
    const keys = page.keys;

    for (let start = 0; start < keys.length; start += 50) {
      await Promise.all(
        keys.slice(start, start + 50).map((key) => env.NOTES.delete(key.name)),
      );
    }

    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);
}

// Test-only helpers that talk to KV directly, bypassing the server, so a test
// can prove the tools really use the NOTES binding.
export async function noteExistsInKv(id: string): Promise<boolean> {
  return (await env.NOTES.get(`note:${id}`)) !== null;
}

export async function deleteNoteInKv(id: string): Promise<void> {
  await env.NOTES.delete(`note:${id}`);
}

// Stores a deliberately unreadable value so a test can check how the tools
// report corrupted data.
export async function putRawNoteInKv(id: string, raw: string): Promise<void> {
  await env.NOTES.put(`note:${id}`, raw, {
    metadata: { title: "Unreadable note", createdAt: new Date().toISOString() },
  });
}

// Writes notes straight into KV so the truncation test can exceed the
// single-page limit without thousands of tool calls.
export async function seedNotes(count: number): Promise<void> {
  const base = Date.now();

  for (let start = 0; start < count; start += 100) {
    const batch: Promise<void>[] = [];

    for (let index = start; index < Math.min(start + 100, count); index++) {
      const id = crypto.randomUUID();
      const createdAt = new Date(base + index).toISOString();
      const title = `Seed note ${index}`;
      const note = { id, title, body: "Seeded for a test.", createdAt };

      batch.push(
        env.NOTES.put(`note:${id}`, JSON.stringify(note), {
          metadata: { title, createdAt },
        }),
      );
    }

    await Promise.all(batch);
  }
}
