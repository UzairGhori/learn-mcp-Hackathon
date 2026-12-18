import { describe, expect, it } from "vitest";
import { listTools } from "./mcp-client";

// Imported on purpose: importing the bad example must register nothing, so the
// live tools/list below must still show only the four production tools.
import { registerBadNoteTool } from "../src/bad-tool.example";

// The four good tools the deployed server must advertise, and nothing else.
// If a learner ever registers the teaching example in src/bad-tool.example.ts,
// this list stops matching and the suite fails before the step can be graded.
const PRODUCTION_TOOL_NAMES = [
  "create_note",
  "delete_note",
  "get_note",
  "list_notes",
];

describe("production tool surface", () => {
  it("advertises exactly the four intended production tools", async () => {
    const tools = await listTools();
    const names = tools.map((tool) => tool.name).sort();

    expect(names).toEqual(PRODUCTION_TOOL_NAMES);
    expect(tools).toHaveLength(PRODUCTION_TOOL_NAMES.length);
  });

  it("never advertises the deliberately bad `notes` example", async () => {
    const tools = await listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).not.toContain("notes");
  });

  it("keeps the bad example as an explicit, unregistered export", async () => {
    // The file exports one registration function and has no side effects, so
    // importing it cannot change the server. Registering it would take an
    // explicit call that no production code makes.
    expect(typeof registerBadNoteTool).toBe("function");

    const tools = await listTools();
    const names = tools.map((tool) => tool.name).sort();

    expect(names).toEqual(PRODUCTION_TOOL_NAMES);
  });
});
