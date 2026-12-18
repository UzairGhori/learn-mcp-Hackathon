// TEACHING EXAMPLE ONLY — NEVER REGISTERED IN THE PRODUCTION SERVER.
//
// This file is one deliberately badly designed MCP tool, used only by
// tool-design-comparison.md. It is NOT imported by src/index.ts, so Wrangler
// never bundles it and the deployed server at /mcp never advertises it. The
// only way to register it is to call registerBadNoteTool(server) explicitly,
// and nothing in this project does. test/tool-design.test.ts guards that it
// stays out of the live tools/list.
//
// Every comment marked BAD is a mistake on purpose. Read it beside the four
// good tools in src/index.ts, then do the opposite.

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// BAD: notes live in a module-level Map, which is isolate-local, temporary
// memory. It may survive several requests in the same isolate, but it is not
// durable and is not reliably shared across isolates or restarts: a note
// saved by one request can be missing on the next. The good tools store
// notes in the NOTES KV namespace instead.
const notes = new Map<string, string>();
let nextId = 1;

// BAD: the whole notebook is one mega-tool. Even though it can create, read,
// list and delete, nothing about its name, description or schema tells the
// model which of those it is about to do.
export function registerBadNoteTool(server: McpServer): void {
  server.registerTool(
    // BAD: a bare noun the user rarely types as an instruction, and a name
    // that says nothing about what the tool returns or changes.
    "notes",
    {
      // BAD: no `title` and no `description`. The model chooses tools from
      // their name, description and schema, so here it has nothing to go on.
      // BAD: a loose input schema. Everything a strict schema should pin down
      // is missing:
      //   - `action` is free text instead of an enum, so typos like "add" or
      //     "remove" reach the handler and fail late.
      //   - every field is optional, so a call with no arguments is accepted.
      //   - `text` accepts anything at all, with no type or length limit.
      //   - no field has a `.describe()`, so their meaning is a guess.
      //   - `.passthrough()` silently accepts unknown keys.
      inputSchema: z
        .object({
          action: z.string(),
          id: z.string().optional(),
          // `any` on purpose for this bad example: it accepts numbers,
          // objects or arrays where the good `create_note` requires a
          // trimmed string body.
          text: z.any().optional(),
          extra: z.unknown().optional(),
        })
        .passthrough(),
      // BAD: no `outputSchema`, so there is no structured content for the
      // model or a widget to rely on. Callers get an untyped text blob.
      // BAD: the annotations are untrue. This tool deletes notes, yet it
      // claims to be read-only, non-destructive and idempotent, so a host
      // like Claude or ChatGPT may skip the confirmation it should show.
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ action, id, text }) => {
      // BAD: a plain string switch over the action. Compare this with the
      // four good tools, where each operation has its own name, schema and
      // annotations, so the model picks the right one before calling.
      if (action === "create") {
        const noteId = String(nextId++);
        notes.set(noteId, JSON.stringify({ id: noteId, text }));

        // BAD: returns only a bare id. No structured content, no title, no
        // creation time, nothing a caller can verify or display.
        return { content: [{ type: "text", text: noteId }] };
      }

      if (action === "list") {
        const all = [...notes.entries()];

        // BAD: returns every note as raw JSON. No limit, no ordering
        // guarantee, no summary, and an ever-growing payload as the
        // notebook fills up.
        return {
          content: [{ type: "text", text: JSON.stringify(all) }],
        };
      }

      if (action === "read") {
        // BAD: a missing id is silently treated as an empty string, so the
        // model gets an opaque failure instead of being told what to fix.
        const raw = notes.get(id ?? "");

        if (raw === undefined) {
          // BAD: an opaque, unrecoverable error code. The model is not told
          // the note is missing, not told to call the list action, and has
          // no way to recover.
          throw new Error("E404");
        }

        // BAD: returns the stored JSON as-is, with no shape check and no
        // field the model can trust.
        return { content: [{ type: "text", text: raw }] };
      }

      if (action === "delete") {
        // BAD: reports success whether or not anything was deleted, so the
        // model cannot tell a real delete from a typo in the id.
        notes.delete(id ?? "");

        // BAD: "ok" says nothing about which note changed.
        return { content: [{ type: "text", text: "ok" }] };
      }

      // BAD: unknown actions throw an opaque code. The good tools fail at the
      // schema boundary with a message the model can act on.
      throw new Error("E5001");
    },
  );
}
