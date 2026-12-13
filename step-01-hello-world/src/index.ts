import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

const greetInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The name of the person to greet."),
});

const greetOutputSchema = z.object({
  greeting: z.string().describe("The friendly greeting that was returned."),
});

const getTimeInputSchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'IANA timezone name, such as "Europe/London" or "America/New_York". Omit it to use UTC.',
    ),
});

const getTimeOutputSchema = z.object({
  timezone: z.string().describe("The IANA timezone used for the formatted time."),
  iso: z.string().describe("The same instant as an ISO 8601 UTC timestamp."),
  formatted: z
    .string()
    .describe("The current date and time formatted for the timezone."),
});

function isValidTimeZone(timeZone: string): boolean {
  try {
    // Intl throws a RangeError for an unknown IANA timezone.
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

// The factory runs once per request, so every request gets a fresh server and
// no request data can leak into module scope.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "1.0.0",
  });

  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Return a friendly greeting for a person by name. Use this when the user asks you to greet, welcome, or say hello to someone.",
      inputSchema: greetInputSchema,
      outputSchema: greetOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}! Welcome to Stockroom.`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get current time",
      description:
        'Return the current date and time. Pass an IANA timezone such as "Europe/London" for local time, or omit it to use UTC. An invalid timezone returns a recoverable error explaining how to fix it.',
      inputSchema: getTimeInputSchema,
      outputSchema: getTimeOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ timezone }) => {
      const timeZone = timezone ?? "UTC";

      if (!isValidTimeZone(timeZone)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown timezone "${timeZone}". Use an IANA timezone name such as "Europe/London" or "America/New_York", or omit the timezone to use UTC.`,
            },
          ],
        };
      }

      const now = new Date();
      const formatted = new Intl.DateTimeFormat("en-US", {
        timeZone,
        dateStyle: "full",
        timeStyle: "long",
      }).format(now);

      return {
        content: [
          { type: "text", text: `Current time in ${timeZone}: ${formatted}` },
        ],
        structuredContent: {
          timezone: timeZone,
          iso: now.toISOString(),
          formatted,
        },
      };
    },
  );

  return server;
}

// Created once when the Worker starts; it holds no request state.
const handler = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx): Promise<Response> {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
