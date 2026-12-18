import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

// Every note lives under one key prefix so notes can be listed together.
const NOTE_PREFIX = "note:";

// A single KV list call inspects at most this many keys. Keeping list_notes
// bounded makes its cost predictable: work does not grow with the notebook,
// and anything beyond this page is reported with `truncated` instead of being
// fetched page after page.
const LIST_PAGE_LIMIT = 1000;

// crypto.randomUUID() returns a UUID v4, so anything else can be rejected
// before the request touches KV.
const noteIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    "Expected a note id: a UUID v4 as returned by list_notes or create_note.",
  )
  .describe("The note's id, exactly as returned by list_notes or create_note.");

const noteSummarySchema = z.object({
  id: z.string().describe("The note's id."),
  title: z.string().describe("The note's title."),
  createdAt: z
    .string()
    .describe("When the note was created, as an ISO 8601 UTC timestamp."),
});

const noteSchema = z.object({
  id: z.string().describe("The note's id."),
  title: z.string().describe("The note's title."),
  body: z.string().describe("The note's full text."),
  createdAt: z
    .string()
    .describe("When the note was created, as an ISO 8601 UTC timestamp."),
});

type Note = z.infer<typeof noteSchema>;
type NoteSummary = z.infer<typeof noteSummarySchema>;

// A read can also fail because the stored value is unreadable. That is not a
// temporary KV problem, so callers report it differently from a transient
// failure.
type ReadNoteResult =
  | { status: "found"; note: Note }
  | { status: "missing" }
  | { status: "corrupt" };

const listNotesInputSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe("How many notes to return after sorting. 1-50; defaults to 20."),
  sort: z
    .enum(["newest", "oldest"])
    .default("newest")
    .describe("Order by creation time: 'newest' first, or 'oldest' first."),
});

const listNotesOutputSchema = z.object({
  notes: z
    .array(noteSummarySchema)
    .describe("The notes in this result, already sorted and limited."),
  returned: z
    .number()
    .int()
    .describe(
      "How many notes this result contains; equals notes.length. This is not the total number stored.",
    ),
  truncated: z
    .boolean()
    .describe(
      "True when more note keys exist under the notes prefix than this call inspected. When true, ordering is guaranteed only among the inspected notes, and uninspected notes may include newer ones.",
    ),
});

const getNoteInputSchema = z.object({ id: noteIdSchema });
const getNoteOutputSchema = z.object({
  note: noteSchema.describe("The note in full, including its body."),
});

const createNoteInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe(
      'A short headline, for example "Karachi Foods wants a price list on Friday".',
    ),
  body: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .describe("What happened, what was agreed, and what to do next."),
});

const createNoteOutputSchema = z.object({
  id: z.string().describe("The new note's id."),
  title: z.string().describe("The title that was stored."),
  createdAt: z.string().describe("When the note was created, as ISO 8601 UTC."),
});

const deleteNoteInputSchema = z.object({ id: noteIdSchema });
const deleteNoteOutputSchema = z.object({
  id: z.string().describe("The id of the note that was deleted."),
  deleted: z
    .boolean()
    .describe("True on success; a missing note returns an error instead."),
});

function noteKey(id: string): string {
  return `${NOTE_PREFIX}${id}`;
}

// KV can only list keys in name order, so the title and creation time travel
// with each key as metadata. That lets list_notes describe a page of notes
// without reading any of their values.
async function listNoteSummaries(): Promise<{
  notes: NoteSummary[];
  truncated: boolean;
}> {
  const page = await env.NOTES.list({
    prefix: NOTE_PREFIX,
    limit: LIST_PAGE_LIMIT,
  });

  const notes: NoteSummary[] = [];

  for (const key of page.keys) {
    const metadata = key.metadata as {
      title?: unknown;
      createdAt?: unknown;
    } | null;

    // Skip keys without usable metadata rather than inventing values.
    if (
      typeof metadata?.title !== "string" ||
      typeof metadata.createdAt !== "string"
    ) {
      continue;
    }

    notes.push({
      id: key.name.slice(NOTE_PREFIX.length),
      title: metadata.title,
      createdAt: metadata.createdAt,
    });
  }

  return { notes, truncated: page.list_complete === false };
}

// A missing note and an unreadable stored value are different results: only
// the former can be explained to the model as "not found", and neither is a
// temporary KV failure.
async function readNote(id: string): Promise<ReadNoteResult> {
  const raw = await env.NOTES.get(noteKey(id));
  if (raw === null) return { status: "missing" };

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { status: "corrupt" };
  }

  // KV holds whatever was written, so check the shape before trusting it.
  const parsed = noteSchema.safeParse(value);
  if (!parsed.success) return { status: "corrupt" };

  return { status: "found", note: parsed.data };
}

// ISO 8601 timestamps sort chronologically as plain strings.
function sortNotes(
  notes: NoteSummary[],
  sort: "newest" | "oldest",
): NoteSummary[] {
  const sorted = [...notes].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  return sort === "newest" ? sorted.reverse() : sorted;
}

// A title may contain newlines, but text summaries are line-oriented: a
// newline would let a title forge extra list items. Flatten it for display
// only; the stored title never changes.
function singleLine(title: string): string {
  return title.replace(/[\r\n]+/g, " ");
}

// The factory runs once per request, so every request gets a fresh server and
// no request data can leak into module scope.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "1.0.0",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List the team's account notes, newest first by default, with each note's id, title and creation time but not its full text. Use this when the user asks which notes exist or asks to see or find notes. To read a note's body, call get_note with an id from this list. When the result's truncated flag is true, not all stored notes were inspected, and the order covers only the notes that were.",
      inputSchema: listNotesInputSchema,
      outputSchema: listNotesOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit = 20, sort = "newest" }) => {
      try {
        const { notes, truncated } = await listNoteSummaries();
        const page = sortNotes(notes, sort).slice(0, limit);

        const lines = page.map(
          (note) =>
            `- ${singleLine(note.title)} (id: ${note.id}, created ${note.createdAt})`,
        );

        const order = sort === "newest" ? "newest" : "oldest";
        let summary: string;

        if (page.length === 0) {
          summary = truncated
            ? "No readable notes were found in the inspected keys."
            : "No notes yet. Create the first one with create_note.";
        } else {
          // `notes` is everything inspected, so it also says whether the
          // requested limit hid notes that were already read.
          summary =
            page.length < notes.length
              ? `Showing ${page.length} of the ${notes.length} notes inspected, ${order} first:\n${lines.join("\n")}`
              : `Found ${page.length} note${page.length === 1 ? "" : "s"}, ${order} first:\n${lines.join("\n")}`;
        }

        const text = truncated
          ? `${summary}\n\nAdditional notes exist but are not included in this result.`
          : summary;

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            notes: page,
            returned: page.length,
            truncated,
          },
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Could not read notes from storage right now. Try again.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get a note",
      description:
        "Fetch one account note in full by its id: title, body and creation time. Use this when you already have a note id from list_notes or create_note. If you only know the title or topic, call list_notes first.",
      inputSchema: getNoteInputSchema,
      outputSchema: getNoteOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      try {
        const result = await readNote(id);

        if (result.status === "missing") {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Note ${id} not found. Use list_notes to see the notes that exist.`,
              },
            ],
          };
        }

        if (result.status === "corrupt") {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Note ${id} is stored in an unexpected format and cannot be read. This is not a temporary problem; use list_notes to see the notes that exist.`,
              },
            ],
          };
        }

        const { note } = result;

        return {
          content: [
            {
              type: "text",
              text: `Note ${id}: "${singleLine(note.title)}"\nCreated: ${note.createdAt}\n\n${note.body}`,
            },
          ],
          structuredContent: { note },
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Could not read this note from storage right now. Try again.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Add a new account note to the team's shared notebook and return its new id. Use this when the user reports something worth keeping about a customer, such as a call, a request or a follow-up. This creates a note only; it does not edit or replace an existing one.",
      inputSchema: createNoteInputSchema,
      outputSchema: createNoteOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ title, body }) => {
      try {
        // The server owns the id, so a caller can never overwrite a note.
        const id = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const note: Note = { id, title, body, createdAt };

        await env.NOTES.put(noteKey(id), JSON.stringify(note), {
          metadata: { title, createdAt },
        });

        return {
          content: [{ type: "text", text: `Created note ${id}: "${singleLine(title)}".` }],
          structuredContent: { id, title, createdAt },
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Could not save the note right now. Try again.",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently delete one account note by its id. Use this only when the user explicitly asks to delete or remove a note, because it cannot be undone. If it is unclear which note, call get_note first.",
      inputSchema: deleteNoteInputSchema,
      outputSchema: deleteNoteOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      try {
        // KV has no transactions or conditional delete, so this check and the
        // delete are two separate operations: another caller can delete the
        // same note in between, and both calls still succeed. KV is also
        // eventually consistent, so a note created in another region can be
        // invisible here for up to a minute; "not found" is advisory, not
        // proof that the note never existed. Step 11's Durable Objects add
        // atomic operations where that matters.
        const result = await readNote(id);

        if (result.status === "missing") {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Note ${id} not found. Use list_notes to see the notes that exist.`,
              },
            ],
          };
        }

        if (result.status === "corrupt") {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Note ${id} is stored in an unexpected format and cannot be verified, so it was not deleted. This is not a temporary problem; an administrator must repair the stored record.`,
              },
            ],
          };
        }

        await env.NOTES.delete(noteKey(id));

        return {
          content: [{ type: "text", text: `Deleted note ${id}.` }],
          structuredContent: { id, deleted: true },
        };
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Could not delete this note right now. Try again.",
            },
          ],
        };
      }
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
