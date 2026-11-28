# PROMPTS.md: AI-assisted development log

I built this project with agentic coding: GitHub Copilot in VS Code, agent mode, with terminal and browser access. The prompts below are in order. After each one I note what the agent did, what I checked, and which decisions came out of it.

## Approach

- **The Cloudflare docs are the source of truth.** The Agents SDK and its sub-packages (`@cloudflare/ai-chat`, `agents/workflows`, `agents/models/ai-sdk`) change quickly. Every API the agent used was checked against the [Agents docs](https://developers.cloudflare.com/agents/) and the installed `.d.ts` files, not against the model's memory.
- **Small, verifiable steps.** Each step ended in something I could check: a typecheck, a build, a live deploy, or a browser test.
- **Test on the real platform.** Workers AI runs only on Cloudflare, so the end-to-end test was done on the deployed Worker, with `wrangler tail` and `wrangler workflows instances describe` for observability.
- **Human review.** I reviewed every generated file before deploying. The bugs found in production are recorded below and were not hidden.

## Session log

### 1. Scoping the requirements

> Context: I need to build an AI-powered app on Cloudflare with four parts:
> (1) an LLM, preferably Llama 3.3 on Workers AI;
> (2) workflow or coordination, using Workflows, Workers, or Durable Objects;
> (3) chat or voice input;
> (4) memory or state.
>
> First read the Agents docs (https://developers.cloudflare.com/agents/), the quick start, and the chat agent example. Then map each requirement to a specific Cloudflare primitive. Propose 2–3 app ideas that use all four parts naturally, not just to tick boxes, and recommend one with a short architecture sketch. Don't write code yet.

- **What the agent did:** read the Agents overview, the [quick start](https://developers.cloudflare.com/agents/getting-started/quick-start/) and the [chat agent example](https://developers.cloudflare.com/agents/examples/chat-agent/). It mapped each requirement to a Cloudflare product and suggested three app ideas.
- **Decision:** a trip planner. It uses all four components naturally:
  - the chat needs memory of preferences;
  - building an itinerary is a long multi-step job that suits a durable Workflow better than a single request.
- **Architecture:**
  - `AIChatAgent`, a Durable Object, handles chat and state;
  - `AgentWorkflow` builds the itinerary;
  - Workers AI runs Llama 3.3;
  - a React UI is served as Workers static assets.

### 2. Implementation

> Build the trip planner with these suggestions:
> - an Agents SDK `AIChatAgent` (a Durable Object backed by SQLite) for chat and per-user state;
> - an `AgentWorkflow` for multi-step itinerary generation that reports progress back to the agent;
> - Llama 3.3 through the `AI` binding;
> - Validate tool inputs .
> - Workflow steps must be safe to retry, with explicit retry settings.
> Done means `tsc --noEmit` and `vite build` both pass, plus a README with run instructions and a PROMPTS.md.

- **What the agent did:**
  - set up the project with Vite, `@cloudflare/vite-plugin`, Wrangler and TypeScript (strict mode);
  - read the installed SDK type definitions before writing code, which confirmed `AIChatAgent<Env, State>`, `runWorkflow()`, `step.reportComplete()`, `onWorkflowProgress/Complete/Error`, `createAI({ binding })`, and the `@cf/meta/llama-3.3-70b-instruct-fp8-fast` model id;
  - wrote the agent ([src/server.ts](src/server.ts)), the workflow ([src/workflow.ts](src/workflow.ts)) and the UI ([src/app.tsx](src/app.tsx)).
- **Design decisions I reviewed:**
  - **Itinerary ids are assigned before the workflow starts.** This avoids a race where workflow callbacks arrive before the state entry exists.
  - **Tool inputs are checked with zod.** This includes length caps, a 1–14 range for days, and `z.coerce` because Llama sometimes sends numbers as strings.
  - **Workflow steps have their own retry and timeout settings,** so a flaky LLM call is retried instead of failing the whole run.
  - **Each browser gets its own Durable Object instance.** The README notes that there is no authentication.
- **Checks:**
  - `tsc --noEmit` initially failed: the optional peer dependency `@ai-sdk/react` was missing, so `useAgentChat` lost its types. Installing it fixed this.
  - `vite build` passed. I confirmed that bundling keeps class names (`constructor.name`), which workflow callbacks need to find the right agent.

### 3. Deployment and production checks

> the account has no `workers.dev` subdomain, and the onboarding link Wrangler prints returns a 404. Check the current `workers.dev` docs and suggest the shortest way to register one. Prefer a CLI path over the dashboard's Git-import flow.

> Then deploy with `npm run deploy` and test the live URL end to end: chat → memory → workflow → UI. Keep `wrangler tail` running and inspect runs with `wrangler workflows instances describe`. Fix whatever breaks, and record the root cause of each problem in PROMPTS.md.

- **What the agent did:** the dev server needed a `workers.dev` subdomain. I left the dashboard's GitHub-import flow without finishing it and deployed with `npm run deploy` instead. The agent then tested the live URL in a browser while running `wrangler tail`.
- **Bug found in production:** the workflow finished but returned `days: []`, and the research notes were cut off mid-sentence. Wrangler's step output showed the cause: Workers AI's default output-token limit. The fixes were:
  - an explicit `maxOutputTokens` for each call;
  - the draft step now throws if the model returns fewer days than requested, so Workflows retries the step instead of saving a bad result.
- **Quality fix:** Llama sometimes put JSON inside string fields. Tighter zod `.describe()` text now asks for plain-text values.
- **Result:** on the deployed Worker, the full flow worked: chat → `updateProfile` (memory) → `planItinerary` → three workflow steps → progress shown live in the UI → finished itinerary.

## Prompts used by the application at runtime

| Prompt | Location |
|---|---|
| Chat system prompt: persona, injected memory, tool-use rules | `systemPrompt()` in [src/server.ts](src/server.ts) |
| Research, itinerary draft (structured output), practical tips | [src/workflow.ts](src/workflow.ts) |

## Cloudflare documentation to read alongside this code

AI-generated code is only as good as its review, and these are the pages I checked the implementation against:

- [Agents overview](https://developers.cloudflare.com/agents/) and the [chat agent example](https://developers.cloudflare.com/agents/examples/chat-agent/)
- [Agents quick start](https://developers.cloudflare.com/agents/getting-started/quick-start/)
- [Workers AI](https://developers.cloudflare.com/workers-ai/): models, limits and JSON mode
- [Workflows](https://developers.cloudflare.com/workflows/): step retries and durability
- [Durable Objects](https://developers.cloudflare.com/durable-objects/): SQLite storage and WebSocket hibernation
- [`workers.dev` routing](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
