# Bad design vs. good design: the `notes` mega-tool

`src/bad-tool.example.ts` is one deliberately badly designed MCP tool called `notes`. It does the same job as the four good tools in `src/index.ts` (`list_notes`, `get_note`, `create_note`, `delete_note`), but in a way that makes the model call it wrong: it has a vague name, no description, a loose schema, no output schema, untrue annotations, opaque errors and storage in isolate-local, temporary Worker memory.

It is a teaching example only. It is **not imported by `src/index.ts`**, so the deployed Worker never advertises it. Read the two files side by side, then read the comparison below.

## The two designs at a glance

| Design aspect | Bad: `notes` (`src/bad-tool.example.ts`) | Good: `list_notes`, `get_note`, `create_note`, `delete_note` (`src/index.ts`) | What the model sees |
| --- | --- | --- | --- |
| **Name** | `notes`: a bare noun that could be anything | `list_notes`, `create_note`, `get_note`, `delete_note`: verb + object | The good names say what each tool does and reuse the words users say. Clients such as claude.ai search tools on the user's words before showing them to the model, so a vague noun may never be picked. |
| **Description** | Missing, and there is no `title` either | Each tool says when to use it, what it returns and what it does not do (for example "to read a note's body, call `get_note`") | The description is the prompt the model chooses from. With none, the model has only a name and an untyped schema to guess from. |
| **Granularity** | One mega-tool for create, list, read and delete, selected by a free-text `action` | One tool per operation | The model can pick the operation it means directly. With the mega-tool it must first guess the right `action` string, and a typo like `"add"` reaches the handler instead of failing at the schema. |
| **Input schema** | `action: z.string()`, every field optional, `text: z.any()`, unknown keys allowed via `.passthrough()`, no field descriptions | An enum for `sort`, a `1-50` integer for `limit`, a UUID check on every `id`, trimmed and length-limited `title` and `body`, every field described | A tight schema turns a bad call into a clear validation error before anything is read or written. The loose schema lets bad arguments through and only fails later, if at all. |
| **Output schema** | None; returns a bare id, raw JSON or `"ok"` as text | Each tool declares an `outputSchema` and returns `structuredContent` beside a short text summary | Structured content gives the model and any UI a fixed shape to use. The bad tool's text blobs have to be re-parsed, and its `"ok"` says nothing about what changed. |
| **Annotations** | Claims `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` even though it deletes | Read tools are marked read-only; `delete_note` is marked `destructiveHint: true`; `create_note` is marked non-idempotent | Hosts use these hints to decide when to ask for confirmation. The bad tool lies, so a host may skip the warning on a delete. The good tools let the host prompt safely. |
| **Errors** | Throws opaque codes: `E404` for a missing note, `E5001` for an unknown action; a wrong `id` on delete still returns `"ok"` | A missing or malformed note returns `isError` with a recoverable message such as "Note … not found. Use list_notes to see the notes that exist." | A recoverable error tells the model what to do next. An opaque code leaves it stuck or guessing. |
| **Storage** | A module-level `Map` in isolate-local, temporary Worker memory | The `NOTES` Workers KV namespace | The `Map` may survive several requests in the same isolate, but it is not durable and is not reliably shared across isolates or restarts, so notes can vanish or differ between copies. Workers KV provides persistent storage shared across Worker isolates, but updates may take time to become visible globally because KV is eventually consistent. |
| **Payload size** | `list` returns every note as raw JSON, with no limit and no ordering guarantee | `list_notes` returns at most 50 summaries (20 by default), newest or oldest, and reports `truncated` | Bounded results keep responses inside the model's context. An unbounded dump eventually does not fit. |

## Realistic user prompts

These are the kind of prompts a sales rep using Stockroom would type, without naming any tool.

| User prompt | With the bad `notes` tool | With the good notes tools |
| --- | --- | --- |
| "Ali at Karachi Foods wants a price list on Friday — make a note of that." | The model sees one vague tool. It has to invent an `action` value (`"create"`, `"add"` or `"save"`?) and hope. A wrong guess throws `E5001`, and the model is not told how to recover. | `create_note` is the only tool whose name and description match "make a note". Its schema requires a non-empty `title` and `body`, so the call either succeeds with a new id or fails with a message the model can fix. |
| "What did I write down about Karachi Foods?" | `notes` with `action: "list"` returns every note as one raw JSON blob. Nothing is sorted, nothing is capped, and the model has to scan all of it. Reading one note risks the opaque `E404`. | `list_notes` returns titles, ids and timestamps, newest first, in a bounded page; the model then calls `get_note` for the body. Both names and descriptions tell it which is which. |
| "Delete the note about Karachi Foods." | The annotations claim `readOnlyHint: true` and `destructiveHint: false`, so the host may not warn the user. An id typed with a small mistake is reported as `"ok"` because the delete never checks whether anything existed. | `delete_note` is marked destructive, so a host such as Claude or ChatGPT can ask for confirmation. A missing id returns a recoverable error pointing to `list_notes`, and the description says to use it only when the user explicitly asks to delete. |
| "Show me all my notes." | The response is every note, entire, with no limit and no summary, growing with the notebook. | `list_notes` returns at most 50 note summaries per call (20 by default), newest or oldest, and sets `truncated` when there are more stored notes than it inspected. |

## Why the good design gets called correctly more often

- **The name and description match the user's words.** The model chooses from name, description and schema, not from the implementation (book lesson 17.2). `create_note` says "create a note"; `notes` says nothing.
- **The schema enforces the rules the prompt cannot.** Enum values, UUID checks, required fields and length limits stop bad calls at the boundary instead of inside the handler (book lesson 14.5). The bad tool accepts every bad argument and fails late.
- **Errors tell the model what to do next.** A missing note says "not found, use `list_notes`"; an unknown action in the bad tool just says `E5001` (book lesson 17.3).
- **No state lives in isolate-local Worker memory.** Notes survive restarts and are shared across copies because they live in KV (book lesson 17.4). The bad tool's `Map` is temporary, isolate-local memory: it may survive several requests in one isolate, but it is not durable and is not reliably shared across isolates or restarts, so notes can disappear or differ between copies.
- **Results are bounded and shaped.** Structured content, a short text summary and a limit keep the response small and predictable, and the model does not have to parse a raw JSON dump.

## How the bad example stays out of production

Four layers keep `notes` out of the deployed server:

1. **It is a pure export.** `src/bad-tool.example.ts` only exports `registerBadNoteTool(server)`. There is no top-level `server.registerTool(...)`, so importing the file registers nothing.
2. **Nothing imports it.** `wrangler.jsonc` points `main` at `src/index.ts`, and esbuild only bundles modules reachable from there. `src/index.ts` does not import `bad-tool.example.ts`, so the file is dead code that never enters the Worker bundle.
3. **Its name and header warn readers.** The `.example.ts` suffix and the banner at the top of the file say it is never registered.
4. **A test guards the live tool list.** `test/tool-design.test.ts` asserts that `tools/list` advertises exactly the four good tools and not `notes`. Registering the example turns the suite red.

To double-check the bundle by hand before deploying, run `npx wrangler deploy --dry-run --outdir .wrangler/dry` inside `step-02-tool-design/`, then search `.wrangler/dry` for `registerBadNoteTool`: it should not appear. Delete `.wrangler/dry` afterwards. (This check is optional; the test above is the automatic guard.)

If you want to see the bad tool fail for yourself, do it on a throwaway branch: import `registerBadNoteTool` into a copy of `src/index.ts`, call it inside `createServer()`, run `npm run dev`, and browse the tools in MCP Inspector. Discard the branch afterwards — never merge it.
