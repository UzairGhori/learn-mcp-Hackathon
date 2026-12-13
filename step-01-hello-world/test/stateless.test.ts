import { exports as workerExports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// The server speaks the MCP 2026-07-28 revision. A modern request proves which
// revision it speaks in two places: the MCP-Protocol-Version header and the
// per-request `_meta` envelope. The server rejects the request when the two
// disagree, so the test sends both from one constant.
const PROTOCOL_VERSION = "2026-07-28";

const MCP_URL = "http://localhost/mcp";
const REQUEST_COUNT = 20;
const GREET_TOOL = "greet";

// The shape of the Worker's default export as this test needs it. The module
// export is reached through `cloudflare:workers`, so the test calls the real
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

type ToolCallResult = {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: { greeting?: string };
  isError?: boolean;
};

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  result?: ToolCallResult;
  error?: { code: number; message: string; data?: unknown };
};

// Names are zero-padded so "User-01" can never be a substring of another name
// such as "User-1" or "User-10". That keeps the cross-talk check exact.
function userName(index: number): string {
  return `User-${String(index).padStart(2, "0")}`;
}

function buildToolCall(
  id: number,
  name: string,
): { headers: Record<string, string>; body: string } {
  const message = {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: {
      // The 2026-07-28 envelope. The SDK requires both reserved keys on every
      // request: the protocol revision and the client capabilities object.
      _meta: {
        "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
      name: GREET_TOOL,
      arguments: { name },
    },
  };

  return {
    headers: {
      "Content-Type": "application/json",
      // A real HTTP request always carries Host; the MCP handler's DNS-rebinding
      // guard checks it. A direct in-process call (the loopback export below) does
      // not add one, so the test supplies it, as a client over the network would.
      Host: "localhost",
      // Accepting both lets the server answer with plain JSON or an SSE stream.
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": PROTOCOL_VERSION,
      // The spec mirrors the body's method and the tool name into headers so
      // intermediaries can route a call without reading the JSON body.
      "Mcp-Method": "tools/call",
      "Mcp-Name": GREET_TOOL,
    },
    body: JSON.stringify(message),
  };
}

// The server may answer either as one JSON document or as a Server-Sent Events
// stream whose `data:` lines each hold one JSON-RPC message. Both are valid on
// the Streamable HTTP transport, so the test accepts both.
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

async function callGreet(index: number, name: string) {
  const { headers, body } = buildToolCall(index, name);
  const response = await worker.fetch(MCP_URL, { method: "POST", headers, body });
  const raw = await response.text();
  const contentType = response.headers.get("content-type") ?? "";
  const label = `request #${index} (${name})`;
  const messages = parseJsonRpcMessages(raw, contentType, label);
  const message = messages.find((entry) => entry.id === index) ?? messages.at(-1);

  return {
    index,
    name,
    status: response.status,
    contentType,
    raw,
    message,
  };
}

// 20 calls is well inside Vitest's default 5 s once the runtime is warm, but
// the first request in a fresh workerd isolate pays the bundle and startup cost.
const TEST_TIMEOUT_MS = 30_000;

describe("stateless MCP server", () => {
  it(`answers ${REQUEST_COUNT} concurrent greet calls without mixing them up`, async () => {
    const calls = Array.from({ length: REQUEST_COUNT }, (_, position) => {
      const index = position + 1;
      return { index, name: userName(index) };
    });

    const expectedNames = calls.map((call) => call.name);
    const settled = await Promise.allSettled(
      calls.map((call) => callGreet(call.index, call.name)),
    );

    // Every problem is collected instead of thrown on the first one, so a
    // failure names the request and the request's own response body.
    const problems: string[] = [];

    settled.forEach((outcome, position) => {
      const { index, name } = calls[position];
      const label = `request #${index} (${name})`;

      if (outcome.status === "rejected") {
        const reason =
          outcome.reason instanceof Error
            ? (outcome.reason.stack ?? outcome.reason.message)
            : String(outcome.reason);
        problems.push(`${label} failed before it returned a response:\n${reason}`);
        return;
      }

      const result = outcome.value;

      if (result.status !== 200) {
        problems.push(
          `${label} returned HTTP ${result.status} (content-type ` +
            `"${result.contentType}").\n  body: ${result.raw}`,
        );
      }

      if (result.message === undefined) {
        problems.push(`${label} produced no JSON-RPC message.\n  body: ${result.raw}`);
        return;
      }

      if (result.message.error !== undefined) {
        problems.push(
          `${label} received JSON-RPC error ${result.message.error.code}: ` +
            `${result.message.error.message}`,
        );
        return;
      }

      if (result.message.id !== index) {
        problems.push(
          `${label} was answered with JSON-RPC id ${String(result.message.id)}, ` +
            `expected its own id ${index}.`,
        );
      }

      if (result.message.result?.isError === true) {
        problems.push(`${label} was flagged isError by the greet tool.`);
      }

      const ownGreeting = `Hello, ${name}! Welcome to Stockroom.`;
      const text = (result.message.result?.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n");
      const structuredGreeting = result.message.result?.structuredContent?.greeting;
      const hasOwnGreeting =
        structuredGreeting === ownGreeting || text.includes(ownGreeting);

      if (!hasOwnGreeting) {
        problems.push(
          `${label} did not contain its own greeting "${ownGreeting}".\n` +
            `  text: ${text || "(none)"}\n` +
            `  structuredContent.greeting: ${JSON.stringify(structuredGreeting ?? null)}`,
        );
      }

      // Cross-talk check: the whole response (envelope included) must mention
      // no other caller's name, which is what a leaked shared server would do.
      const leakedNames = expectedNames.filter(
        (otherName) => otherName !== name && result.raw.includes(otherName),
      );

      if (leakedNames.length > 0) {
        problems.push(
          `${label} leaked another caller's name(s): ${leakedNames.join(", ")}.` +
            `\n  body: ${result.raw}`,
        );
      }
    });

    expect(expectedNames).toHaveLength(REQUEST_COUNT);

    expect(
      problems,
      problems.length === 0 ?
        ""
      : `\n${problems.length} of ${REQUEST_COUNT} concurrent greet calls failed:\n\n${problems.join("\n\n")}`,
    ).toEqual([]);
  }, TEST_TIMEOUT_MS);
});
