https://learn-mcp-step-01.ughori435.workers.dev/mcp

# Step 01: Hello World — Notes

This folder has a minimal remote MCP server for Stockroom, written in TypeScript and running on Cloudflare Workers. It serves `/mcp` over Streamable HTTP using Cloudflare's stateless `createMcpHandler`, and it exposes two tools: `greet` (required `name`) and `get_time` (optional IANA `timezone`).

## Run it locally

From inside `step-01-hello-world/`:

```bash
npm install
npm run dev
```

`npm run dev` starts the local Worker with Wrangler. The MCP endpoint is then `http://127.0.0.1:8787/mcp`. Stop it with `Ctrl+C`.

## Inspect it with the MCP Inspector

Start the server first, then run:

```bash
npx @modelcontextprotocol/inspector
```

In the Inspector, choose **Streamable HTTP** as the transport, enter `http://127.0.0.1:8787/mcp`, connect, list the tools, and call each one.

## Run the tests

```bash
npm test
```

This runs Vitest with Cloudflare's Vitest plugin, so the test executes inside the Workers runtime (workerd) using the same `wrangler.jsonc` as the deployed Worker. `test/stateless.test.ts` sends 20 concurrent `tools/call` requests to `greet`, each with a different name (`User-01` to `User-20`), and checks that every response contains its own greeting and no other caller's name.

## Type-check

```bash
npm run typecheck
```

This runs `wrangler types` to regenerate `worker-configuration.d.ts`, then `tsc --noEmit`. TypeScript is used only for checking, because Wrangler bundles the code.

## Deploy

```bash
npx wrangler login
npm run deploy
```

The Worker is named `learn-mcp-step-01` and is published at `https://learn-mcp-step-01.ughori435.workers.dev/mcp`.

## Verified MCP Inspector tests

The Inspector was used against both the local server and the live deployment. `tools/list` showed both `greet` and `get_time`, and both tools were called successfully.

| Check | Local (`http://127.0.0.1:8787/mcp`) | Live (`https://learn-mcp-step-01.ughori435.workers.dev/mcp`) |
|---|---|---|
| `tools/list` shows `greet` and `get_time` | Passed | Passed |
| `tools/call` on `greet` | Passed | Passed |
| `tools/call` on `get_time` | Passed | Passed |

Responses seen during the checks:

- Local `greet` with `Local-Check`: `Hello, Local-Check! Welcome to Stockroom.`
- Live `greet` with `Live-Check`: `Hello, Live-Check! Welcome to Stockroom.`
- Local `get_time` with `UTC`: `Current time in UTC: Friday, December 11, 2026 at 6:15:54 PM UTC`
- Live `get_time` with `Asia/Karachi`: `Current time in Asia/Karachi: Friday, December 11, 2026 at 11:15:25 PM GMT+5`

The live endpoint was checked again on December 12, 2026 with a direct `tools/list` request and a `greet` call. Both returned HTTP 200, the tools were listed, and the greeting came back as expected.

## Stateless test result

The 20-concurrent-call test passed. The verified run on December 12, 2026 finished with `Test Files 1 passed (1)` and `Tests 1 passed (1)` in about 57 seconds, and an earlier run on December 11, 2026 passed as well. No response contained another caller's name, which shows the handler keeps no state between requests and that each request gets its own fresh server from the factory.

`npm run typecheck` also passed on December 11, 2026 with no diagnostics.

## ChatGPT integration

ChatGPT was connected to the live server as a custom MCP server and worked. In the test chat, ChatGPT called `greet` and returned `"Hello, Uzair! Welcome to Stockroom."`, then called `get_time` with `Asia/Karachi` and returned the correct local date and time. The screenshot saved in this folder, `ChatgptTest.PNG`, shows both calls marked as successfully executed. It still needs to be renamed to `chatgpt.png` to match the submission checklist.

## Claude integration: limitation

Claude integration was **not** completed and is not claimed here. The Claude account is on the Free plan, which allows only one custom connector, and that single connection is already used by an existing connector that is important and must be kept. Adding this step's `/mcp` URL would mean removing it, so no connector was added.

The existing connector was preserved exactly as it was: it was not removed, edited, renamed or reconfigured, and no connector settings were changed. As a result, there is no `claude.png` screenshot yet. This limitation needs a plan or account change before Step 01 can be marked complete in Claude.

## Reflection

- **What I learned:** how a remote MCP server works end to end: defining tools with schemas, serving `/mcp` over Streamable HTTP with a stateless handler, testing with the MCP Inspector and Vitest, and deploying a Worker to a public URL.
- **What was hard and how I got past it:** the stateless test was the hard part, because SDK v2 expects the protocol version and client capabilities in `_meta` plus matching request headers; I read the spec and the handler docs, then sent both from one constant so they could not drift apart.
- **What I will learn next on my own:** tool design in Step 02, especially writing clearer descriptions and tighter input schemas so the model picks the right tool.
