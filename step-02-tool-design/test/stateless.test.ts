import { beforeEach, describe, expect, it } from "vitest";
import { callTool, deleteAllNotes, toolText } from "./mcp-client";

const REQUEST_COUNT = 20;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// 20 creates plus 20 follow-up reads is well inside Vitest's default timeout
// once the runtime is warm, but the first request in a fresh workerd isolate
// pays the bundle and startup cost.
const TEST_TIMEOUT_MS = 60_000;

// Names are zero-padded so "Note-01" can never be a substring of another name
// such as "Note-1" or "Note-10". That keeps the cross-talk check exact.
function noteTitle(index: number): string {
  return `Note-${String(index).padStart(2, "0")}`;
}

function noteBody(title: string): string {
  return `Body for ${title}.`;
}

describe("stateless MCP server", () => {
  beforeEach(deleteAllNotes);

  it(`answers ${REQUEST_COUNT} concurrent create_note calls without mixing them up`, async () => {
    const calls = Array.from({ length: REQUEST_COUNT }, (_, position) => {
      const index = position + 1;
      const title = noteTitle(index);
      return { index, title, body: noteBody(title) };
    });

    const expectedTitles = calls.map((call) => call.title);
    const created = await Promise.allSettled(
      calls.map((call) =>
        callTool("create_note", { title: call.title, body: call.body }),
      ),
    );

    const problems: string[] = [];
    const stored = new Map<string, { title: string; body: string }>();

    created.forEach((outcome, position) => {
      const { title, body } = calls[position];
      const label = `create_note for "${title}"`;

      if (outcome.status === "rejected") {
        const reason =
          outcome.reason instanceof Error
            ? (outcome.reason.stack ?? outcome.reason.message)
            : String(outcome.reason);
        problems.push(`${label} failed before it returned a response:\n${reason}`);
        return;
      }

      const { error, result, raw } = outcome.value;

      if (error !== undefined) {
        problems.push(
          `${label} received JSON-RPC error ${error.code}: ${error.message}`,
        );
        return;
      }

      if (result?.isError === true) {
        problems.push(`${label} was flagged isError: ${toolText(result)}`);
        return;
      }

      const note = result?.structuredContent as
        | { id?: string; title?: string; createdAt?: string }
        | undefined;

      if (
        note?.id === undefined ||
        note.title === undefined ||
        note.createdAt === undefined
      ) {
        problems.push(
          `${label} returned no usable structuredContent.\n  body: ${raw}`,
        );
        return;
      }

      if (note.title !== title) {
        problems.push(
          `${label} stored the wrong title "${note.title}".\n  body: ${raw}`,
        );
      }

      if (!UUID_V4.test(note.id)) {
        problems.push(`${label} returned a non-UUID id "${note.id}".`);
      }

      if (stored.has(note.id)) {
        problems.push(`${label} reused another caller's id "${note.id}".`);
      }

      stored.set(note.id, { title, body });

      // Cross-talk check: the whole response must mention no other note's
      // title, which is what a leaked shared server would do.
      const leaked = expectedTitles.filter(
        (otherTitle) => otherTitle !== title && raw.includes(otherTitle),
      );

      if (leaked.length > 0) {
        problems.push(
          `${label} leaked another caller's title(s): ${leaked.join(", ")}.` +
            `\n  body: ${raw}`,
        );
      }
    });

    expect(
      problems,
      problems.length === 0 ? "" : (
        `\n${problems.length} of ${REQUEST_COUNT} concurrent creates failed:\n\n${problems.join("\n\n")}`
      ),
    ).toEqual([]);

    expect(stored.size).toBe(REQUEST_COUNT);

    // Each note is read back by a separate request, so the test proves that
    // concurrent requests stay independent and nothing leaks between them.
    // It does not prove on its own that notes live in KV: the Worker runs in
    // this test's isolate, so module-level state would survive too.
    // notes.test.ts checks the NOTES binding directly.
    const entries = [...stored];
    const retrieved = await Promise.allSettled(
      entries.map(([id]) => callTool("get_note", { id })),
    );

    const retrievalProblems: string[] = [];

    retrieved.forEach((outcome, position) => {
      const [id, expected] = entries[position];
      const label = `get_note for "${expected.title}"`;

      if (outcome.status === "rejected") {
        retrievalProblems.push(
          `${label} failed before it returned a response:\n${String(outcome.reason)}`,
        );
        return;
      }

      const { error, result } = outcome.value;

      if (error !== undefined) {
        retrievalProblems.push(
          `${label} received JSON-RPC error ${error.code}: ${error.message}`,
        );
        return;
      }

      if (result?.isError === true) {
        retrievalProblems.push(
          `${label} was flagged isError: ${toolText(result)}`,
        );
        return;
      }

      const note = (result?.structuredContent as
        | { note?: { id?: string; title?: string; body?: string } }
        | undefined)?.note;

      if (note?.id !== id) {
        retrievalProblems.push(
          `${label} returned the wrong note id "${note?.id ?? "(none)"}", expected "${id}".`,
        );
      }

      if (note?.title !== expected.title) {
        retrievalProblems.push(
          `${label} returned the wrong title "${note?.title ?? "(none)"}".`,
        );
      }

      if (note?.body !== expected.body) {
        retrievalProblems.push(
          `${label} returned the wrong body "${note?.body ?? "(none)"}".`,
        );
      }
    });

    expect(
      retrievalProblems,
      retrievalProblems.length === 0 ? "" : (
        `\n${retrievalProblems.length} of ${REQUEST_COUNT} retrievals failed:\n\n${retrievalProblems.join("\n\n")}`
      ),
    ).toEqual([]);
  }, TEST_TIMEOUT_MS);
});
