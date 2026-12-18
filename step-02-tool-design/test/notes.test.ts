import { beforeEach, describe, expect, it } from "vitest";
import {
  callTool,
  deleteAllNotes,
  deleteNoteInKv,
  listTools,
  noteExistsInKv,
  putRawNoteInKv,
  seedNotes,
  toolText,
  type ToolCallResult,
} from "./mcp-client";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TRUNCATION_MESSAGE =
  "Additional notes exist but are not included in this result.";

const LIST_PAGE_LIMIT = 1000;

// Narrows a successful result to its structured content. Output schemas are
// validated by the server, so the cast only names the shape for the test.
function structured<T>(result: ToolCallResult | undefined): T {
  expect(result?.isError).not.toBe(true);
  expect(result?.structuredContent).toBeDefined();
  return result?.structuredContent as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createNote(title: string, body = `Body for ${title}.`) {
  return callTool("create_note", { title, body });
}

describe("notes tools", () => {
  beforeEach(deleteAllNotes);

  describe("tool definitions", () => {
    it("advertises exactly the four notes tools with titles, schemas and safety annotations", async () => {
      const tools = await listTools();

      expect(tools.map((tool) => tool.name).sort()).toEqual([
        "create_note",
        "delete_note",
        "get_note",
        "list_notes",
      ]);

      const byName = new Map(tools.map((tool) => [tool.name, tool]));

      for (const tool of tools) {
        expect(tool.title, `${tool.name} has a title`).toBeTruthy();
        expect(tool.description, `${tool.name} has a description`).toBeTruthy();
        expect(tool.outputSchema?.type, `${tool.name} has an output schema`)
          .toBe("object");
      }

      expect(byName.get("list_notes")?.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });

      expect(byName.get("get_note")?.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });

      expect(byName.get("create_note")?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });

      // A delete is destructive, and the tool's result is not idempotent: a
      // repeat call returns a "not found" error rather than success.
      expect(byName.get("delete_note")?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      });

      expect(
        Object.keys(byName.get("list_notes")?.outputSchema?.properties ?? {}).sort(),
      ).toEqual(["notes", "returned", "truncated"]);

      expect(
        Object.keys(byName.get("get_note")?.outputSchema?.properties ?? {}),
      ).toEqual(["note"]);

      expect(
        Object.keys(byName.get("create_note")?.outputSchema?.properties ?? {}).sort(),
      ).toEqual(["createdAt", "id", "title"]);

      expect(
        Object.keys(byName.get("delete_note")?.outputSchema?.properties ?? {}).sort(),
      ).toEqual(["deleted", "id"]);
    });
  });

  describe("KV backing", () => {
    it("reads get_note from KV, so deleting the stored entry directly makes it unavailable", async () => {
      const created = structured<{ id: string }>(
        (await createNote("KV-backed", "Proves the create path writes to KV."))
          .result,
      );

      // The create path must have written to KV, not to Worker memory.
      expect(await noteExistsInKv(created.id)).toBe(true);

      // Bypass the server entirely: only a KV-backed read can notice this.
      await deleteNoteInKv(created.id);
      expect(await noteExistsInKv(created.id)).toBe(false);

      const fetched = await callTool("get_note", { id: created.id });
      expect(fetched.result?.isError).toBe(true);
      expect(toolText(fetched.result)).toContain("not found");
    });

    it("reports corrupted stored data as not temporary", async () => {
      const unreadable = [
        "{not valid json",
        JSON.stringify({ id: crypto.randomUUID(), title: "Missing fields" }),
      ];

      for (const raw of unreadable) {
        const id = crypto.randomUUID();
        await putRawNoteInKv(id, raw);

        const { result } = await callTool("get_note", { id });

        expect(result?.isError).toBe(true);

        const text = toolText(result);
        expect(text).toContain("unexpected format");
        expect(text).not.toMatch(/try again/i);
      }
    });
  });

  describe("create_note", () => {
    it("returns the new id, title and creation time in text and structured content", async () => {
      const { result, error } = await createNote("Karachi Foods price list");

      expect(error).toBeUndefined();

      const note = structured<{ id: string; title: string; createdAt: string }>(
        result,
      );

      expect(note.id).toMatch(UUID_V4);
      expect(note.title).toBe("Karachi Foods price list");
      expect(Number.isNaN(Date.parse(note.createdAt))).toBe(false);
      expect(Object.keys(note).sort()).toEqual(["createdAt", "id", "title"]);

      const text = toolText(result);
      expect(text).toContain(note.id);
      expect(text).toContain("Karachi Foods price list");
    });

    it("stores trimmed titles and bodies", async () => {
      const { result } = await callTool("create_note", {
        title: "  Trimmed title  ",
        body: "  spaced body  ",
      });

      const note = structured<{ id: string; title: string }>(result);
      expect(note.title).toBe("Trimmed title");

      const fetched = await callTool("get_note", { id: note.id });
      const stored = structured<{ note: { body: string } }>(fetched.result);

      expect(stored.note.body).toBe("spaced body");
    });

    it("rejects blank and oversized input without writing anything", async () => {
      const attempts = [
        { title: "   ", body: "ok" },
        { title: "x".repeat(121), body: "ok" },
        { title: "ok", body: "y".repeat(2001) },
      ];

      for (const args of attempts) {
        const { result } = await callTool("create_note", args);
        expect(
          result?.isError,
          `create_note should reject ${JSON.stringify(args).slice(0, 40)}`,
        ).toBe(true);
      }

      const listed = await callTool("list_notes", {});
      const page = structured<{ notes: unknown[]; returned: number }>(
        listed.result,
      );

      expect(page.returned).toBe(0);
      expect(page.notes).toEqual([]);
    });

    it("rejects a note without a body and writes nothing", async () => {
      const { result } = await callTool("create_note", { title: "No body" });

      expect(result?.isError).toBe(true);

      const listed = await callTool("list_notes", {});
      const page = structured<{ returned: number }>(listed.result);

      expect(page.returned).toBe(0);
    });
  });

  describe("get_note", () => {
    it("returns the full note body", async () => {
      const created = structured<{ id: string }>(
        (await createNote("Full note", "First line.\nSecond line.")).result,
      );

      const { result } = await callTool("get_note", { id: created.id });
      const note = structured<{
        note: { id: string; title: string; body: string; createdAt: string };
      }>(result).note;

      expect(note.id).toBe(created.id);
      expect(note.title).toBe("Full note");
      expect(note.body).toBe("First line.\nSecond line.");
      expect(toolText(result)).toContain("First line.");
    });

    it("returns a recoverable error for a well-formed id that does not exist", async () => {
      const { result } = await callTool("get_note", {
        id: crypto.randomUUID(),
      });

      expect(result?.isError).toBe(true);

      const text = toolText(result);
      expect(text).toContain("not found");
      expect(text).toContain("list_notes");
    });

    it("rejects a malformed id with an actionable error", async () => {
      const { result } = await callTool("get_note", { id: "not-a-uuid" });

      expect(result?.isError).toBe(true);
      expect(toolText(result)).toContain("Expected a note id");
    });
  });

  describe("list_notes", () => {
    it("returns an empty, friendly result when there are no notes", async () => {
      const { result } = await callTool("list_notes", {});
      const page = structured<{
        notes: unknown[];
        returned: number;
        truncated: boolean;
      }>(result);

      expect(page.notes).toEqual([]);
      expect(page.returned).toBe(0);
      expect(page.truncated).toBe(false);
      expect(toolText(result)).toContain("No notes yet");
    });

    it("flattens a title's newlines in display summaries but stores it unchanged", async () => {
      const created = structured<{ id: string }>(
        (await createNote("First line\nSecond line")).result,
      );

      const fetched = await callTool("get_note", { id: created.id });
      const note = structured<{ note: { title: string } }>(fetched.result).note;

      // The stored title keeps its newline, but the line-oriented list must not.
      expect(note.title).toBe("First line\nSecond line");

      const listed = await callTool("list_notes", {});
      const text = toolText(listed.result);

      expect(text).toContain("- First line Second line");
      expect(text).not.toContain("First line\nSecond line");
    });

    it("sorts newest first and oldest first", async () => {
      await createNote("First");
      await sleep(15);
      await createNote("Second");
      await sleep(15);
      await createNote("Third");

      const newest = structured<{ notes: Array<{ title: string }> }>(
        (await callTool("list_notes", { sort: "newest" })).result,
      );

      expect(newest.notes.map((note) => note.title)).toEqual([
        "Third",
        "Second",
        "First",
      ]);

      const oldest = structured<{ notes: Array<{ title: string }> }>(
        (await callTool("list_notes", { sort: "oldest" })).result,
      );

      expect(oldest.notes.map((note) => note.title)).toEqual([
        "First",
        "Second",
        "Third",
      ]);
    });

    it("respects limit and reports how many notes were returned", async () => {
      for (const title of ["One", "Two", "Three"]) {
        await createNote(title);
        await sleep(5);
      }

      const { result } = await callTool("list_notes", { limit: 2 });
      const page = structured<{
        notes: Array<{ title: string }>;
        returned: number;
        truncated: boolean;
      }>(result);

      expect(page.notes).toHaveLength(2);
      expect(page.returned).toBe(2);
      expect(page.truncated).toBe(false);
      expect(page.notes.map((note) => note.title)).toEqual(["Three", "Two"]);
      expect(toolText(result)).toContain("Showing 2 of the 3 notes inspected");
    });

    it("applies the default limit and sort when called with no arguments", async () => {
      await createNote("Only note");

      const { result } = await callTool("list_notes", {});
      const page = structured<{
        notes: Array<{ title: string }>;
        returned: number;
      }>(result);

      expect(page.returned).toBe(1);
      expect(page.notes[0]?.title).toBe("Only note");
    });

    it("applies the default limit of 20 when more notes exist", async () => {
      await seedNotes(25);

      const { result } = await callTool("list_notes", {});
      const page = structured<{
        notes: Array<{ title: string }>;
        returned: number;
        truncated: boolean;
      }>(result);

      expect(page.returned).toBe(20);
      expect(page.notes).toHaveLength(20);
      expect(page.truncated).toBe(false);
      expect(page.notes[0]?.title).toBe("Seed note 24");
      expect(page.notes[19]?.title).toBe("Seed note 5");
      expect(toolText(result)).toContain("Showing 20 of the 25 notes inspected");
    });

    it("rejects an unknown sort order", async () => {
      const { result } = await callTool("list_notes", { sort: "sideways" });

      expect(result?.isError).toBe(true);
    });

    it("rejects limit values outside 1-50", async () => {
      for (const limit of [0, 51]) {
        const { result } = await callTool("list_notes", { limit });

        expect(result?.isError, `limit ${limit} should be rejected`).toBe(true);
      }
    });

    it("marks the result truncated and says so when more notes exist than one page", async () => {
      await seedNotes(LIST_PAGE_LIMIT + 1);

      const { result } = await callTool("list_notes", { limit: 5 });
      const page = structured<{
        notes: unknown[];
        returned: number;
        truncated: boolean;
      }>(result);

      expect(page.notes).toHaveLength(5);
      expect(page.returned).toBe(5);
      expect(page.truncated).toBe(true);
      expect(toolText(result)).toContain(TRUNCATION_MESSAGE);
    }, 60_000);
  });

  describe("delete_note", () => {
    it("deletes a note so a later get cannot find it", async () => {
      const created = structured<{ id: string }>(
        (await createNote("Disposable")).result,
      );

      const deleted = await callTool("delete_note", { id: created.id });

      expect(
        structured<{ id: string; deleted: boolean }>(deleted.result),
      ).toEqual({ id: created.id, deleted: true });
      expect(toolText(deleted.result)).toContain(created.id);

      const fetched = await callTool("get_note", { id: created.id });
      expect(fetched.result?.isError).toBe(true);
    });

    it("deleting one note leaves another note readable", async () => {
      const keep = structured<{ id: string }>(
        (await createNote("Keep me")).result,
      );
      const remove = structured<{ id: string }>(
        (await createNote("Remove me")).result,
      );

      await callTool("delete_note", { id: remove.id });

      const fetched = await callTool("get_note", { id: keep.id });
      const note = structured<{ note: { title: string } }>(fetched.result).note;

      expect(note.title).toBe("Keep me");

      const listed = await callTool("list_notes", {});
      const page = structured<{ notes: Array<{ title: string }> }>(listed.result);

      expect(page.notes.map((entry) => entry.title)).toEqual(["Keep me"]);
    });

    it("returns a recoverable error when the note is already gone", async () => {
      const created = structured<{ id: string }>(
        (await createNote("Gone")).result,
      );

      await callTool("delete_note", { id: created.id });

      const second = await callTool("delete_note", { id: created.id });

      expect(second.result?.isError).toBe(true);

      const text = toolText(second.result);
      expect(text).toContain("not found");
      expect(text).toContain("list_notes");
    });
  });
});
