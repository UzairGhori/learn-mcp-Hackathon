https://learn-mcp-step-02.ughori435.workers.dev/mcp


# Step 02 — Tool Design

## Project
Stockroom Business MCP Application — Panaversity FDE Hackathon

## Implementation

Implemented four MCP tools using TypeScript, Cloudflare Workers, MCP SDK, Zod, and Cloudflare KV.

| Tool | Purpose |
|---|---|
| `create_note` | Create and store a note |
| `get_note` | Retrieve a note by ID |
| `list_notes` | List notes, newest first |
| `delete_note` | Delete a note by ID |

## Storage

- Storage: Cloudflare Workers KV
- Binding: `NOTES`
- Namespace: `learn-mcp-step-02-notes`
- Note key format: `note:<uuid>`
- Notes are stored as JSON.

## Deployment

- Worker name: `learn-mcp-step-02`
- Production endpoint: https://learn-mcp-step-02.ughori435.workers.dev
- MCP endpoint: https://learn-mcp-step-02.ughori435.workers.dev/mcp
- Deployment status: Successful
- Cloudflare KV binding: Verified
- Version ID: `fe2a888f-2f34-43f0-b2c9-85db4fb9c1ab`

## Testing

Remote testing performed using MCP Inspector against the deployed Cloudflare Worker.

| Test | Result |
|---|---|
| Tools discovery — exactly four tools | PASS |
| `create_note` | PASS |
| `get_note` | PASS |
| `list_notes` | PASS |
| `delete_note` | PASS |
| Retrieve note after deletion | PASS — expected "Note not found" |

### Remote test note

- Test title: `Step 02 Remote Test`
- Test ID: `d4cc4728-7b35-4eef-923c-ba0a074b4bd8`
- Created successfully, retrieved successfully, listed successfully, and deleted successfully.
- A subsequent retrieval correctly returned `Note not found`.

### ChatGPT Client Testing

Tested the deployed Step 02 MCP server from ChatGPT:

1. **Create note** — `create_note` was selected and the note was created. A follow-up `get_note` confirmed the stored title and body.
2. **List notes** — `list_notes` returned two saved notes, including the `Customer Follow-up` note and an older `Step 02 Remote Test` note.
3. **Retrieve note** — `get_note` retrieved the complete `Customer Follow-up` note.
4. **Delete note** — `delete_note` returned `deleted: true`. KV deletion visibility may be delayed because Workers KV is eventually consistent.
5. **Create and retrieve** — `create_note` saved the `Stock Check` reminder, and `get_note` confirmed its contents.

The screenshot `chatgpt.png` is saved in this folder.

## Automated Tests

- Vitest test suite: 26 tests passed.
- TypeScript typecheck: Passed.
- Stateless and notes tests: Passed.

## Compatibility and Testing Limitations

- Remote MCP testing was completed with MCP Inspector.
- ChatGPT and Claude client testing must be recorded separately if performed.
- Do not mark Claude testing complete unless it is actually performed.
- Claude client testing was not completed because the existing Free-plan MCP connector setup could not be changed.
- No Claude screenshot is claimed.

## Reflection

Step 02 demonstrates how to design MCP tools with clear descriptions, validated input and output schemas, structured responses, error handling, annotations, and persistent storage using Cloudflare KV.

The deployed server successfully supports creating, retrieving, listing, and deleting notes.

## Completion Status

- [x] Four tools implemented
- [x] Automated tests passed
- [x] Typecheck passed
- [x] Cloudflare Worker deployed
- [x] Production KV binding verified
- [x] Remote MCP Inspector tests passed
- [ ] Required client-specific testing and screenshots reviewed
- [ ] Final Git review
- [ ] Commit and push
- [ ] Completion tag

## Personal Reflection

**What I learned:** I learned how to design MCP tools with clear descriptions, Zod input validation, structured outputs, annotations, and useful error handling. I also learned how Cloudflare Workers KV stores data across requests.

**What was hard and how I got past it:** Understanding remote MCP testing and verifying persistent KV storage was challenging. I solved this by testing all four tools with MCP Inspector and checking that notes could be created, retrieved, listed, and deleted successfully.

**What I will learn next on my own:** I will learn more about MCP tool selection, client-side integration, and how to build more reliable business applications using MCP.
