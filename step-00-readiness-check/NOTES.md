# Step 00 — Readiness Check

## Tool Versions

| Tool | Version |
|---|---|
| Node.js | v26.15.0 |
| npm | 11.16.0 |
| Git | 2.52.0.windows.1 |
| Wrangler | 4.172.1 |

Note: The README specifies Node.js 24 LTS (24.22.1 or later). Node.js 26.15.0 was detected. Verify the required Node.js 24 LTS setup before marking this requirement complete.

## Seven Readiness Checks

| Check | Passed? | What I read / learned |
|---|---|---|
| Git / GitHub | In progress | Fork and clone verified. Still need to demonstrate diff, commit, tag and push. |
| Terminal | Partial | PowerShell commands, environment variables, Node.js, npm, Git and Wrangler versions. Node.js requirement needs verification. |
| TypeScript | Yes | Zod validation, `.int()`, `await fetch()`, HTTP 404 handling. |
| HTTP / JSON / APIs | Yes | GitHub API returned HTTP 200, JSON content type, default branch `main`. |
| SQL Basics | Yes | JOIN, WHERE, GROUP BY, SUM, Primary Key and Foreign Key. |
| Keeping Secrets Safe | Yes | `.gitignore`, `.dev.vars`, `wrangler secret put NEON_URL`, rotate leaked keys. |
| Claude Project | Yes | Review plans and permissions, manually start relevant skills, never allow automatic commits or pushes. |

## Reflection

### What did I learn?
I learned the basics of GitHub, terminal commands, TypeScript validation, APIs, SQL, secrets safety and Claude Project workflows.

### What was difficult, and how did I overcome it?
I practiced unfamiliar commands step by step, checked their output and corrected my understanding with guidance.

### What will I learn next independently?
I will practice Git diff, commit, tag and push, verify my Node.js setup, and continue learning MCP server development.

---

# Step 01 — Hello World: A Minimal Remote MCP Server on Cloudflare

**Live MCP endpoint:** https://learn-mcp-step-01.ughori435.workers.dev/mcp

## Local and live MCP Inspector checks

The MCP Inspector UI was used successfully against both servers. The live Inspector connection succeeded, `tools/list` showed both tools, and both `greet` and `get_time` were executed successfully.

| Check | Local (`http://127.0.0.1:8787/mcp`) | Live (`https://learn-mcp-step-01.ughori435.workers.dev/mcp`) |
|---|---|---|
| `tools/list` shows `greet` and `get_time` | ✅ | ✅ |
| `tools/call` → `greet` | ✅ | ✅ |
| `tools/call` → `get_time` | ✅ | ✅ |

Responses recorded from the endpoint checks:

- Local `greet` → `Hello, Local-Check! Welcome to Stockroom.`
- Live `greet` → `Hello, Live-Check! Welcome to Stockroom.`
- Local `get_time` (`UTC`) → `Current time in UTC: Friday, December 11, 2026 at 6:15:54 PM UTC`
- Live `get_time` (`Asia/Karachi`) → `Current time in Asia/Karachi: Friday, December 11, 2026 at 11:15:25 PM GMT+5`

## Automated checks

- `npm run typecheck` — **passed**: `wrangler types` regenerated the Worker types, then `tsc` finished with no diagnostics.
- `npm test` — **passed**: `Test Files 1 passed (1)`, `Tests 1 passed (1)`. `test/stateless.test.ts` sends 20 concurrent `tools/call` requests to `greet` with the unique names `User-01`…`User-20` and asserts that every response contains its own greeting and no other caller's name.

## Cloudflare deployment

- Worker: `learn-mcp-step-01`
- Deployment succeeded: created `2026-12-11T18:03:23.217Z`, version `cc4d3dfd-aa76-430f-9996-8497e1cbff6a` at 100% of traffic.
- Live `/mcp` verified over HTTPS with `tools/list` and `tools/call` for both tools (HTTP 200, `application/json`).

## Not recorded here yet

Use from claude.ai / Claude Desktop and ChatGPT, screenshots (`claude.png`, `chatgpt.png`), the `step-01-done` tag, the submission form and the reflection are not recorded in this file.

