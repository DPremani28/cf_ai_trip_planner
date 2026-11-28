# cf_ai_trip_planner — Wayfinder

An AI-powered travel planner built entirely on Cloudflare. Chat with **Wayfinder**: it remembers your travel preferences across sessions, and when you ask for a trip it starts a durable, multi-step **Workflow** that researches the destination and builds a day-by-day itinerary. The itinerary appears live in the sidebar.

## How it meets the assignment

| Requirement | Implementation |
|---|---|
| **LLM** | Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) on Workers AI, called through the AI SDK and the `agents/models/ai-sdk` provider. The model uses tool calling in chat and structured JSON output in the workflow. |
| **Workflow / coordination** | `TripPlannerAgent` is a Durable Object (Agents SDK `AIChatAgent`) that coordinates the chat and tools. `ItineraryWorkflow` is a Cloudflare Workflow (`AgentWorkflow`) with three retried steps (research → draft days → practical tips). It reports progress and the result back to the agent. |
| **User input** | A React chat UI served as static assets by the same Worker. It streams over WebSocket with `useAgent` and `useAgentChat`. |
| **Memory / state** | Each traveler gets their own agent instance. Chat history is saved in the Durable Object's SQLite database. The traveler profile (home city, budget, style, interests, constraints) and all itineraries are kept in agent state and synced live to the UI. |

## Architecture

```mermaid
flowchart LR
    UI[React chat UI] <-- WebSocket: chat stream + state sync --> A[TripPlannerAgent<br/>Durable Object + SQLite]
    A -- streamText + tools --> L[Workers AI<br/>Llama 3.3]
    A -- runWorkflow --> W[ItineraryWorkflow]
    W -- research / draft / tips --> L
    W -- progress + reportComplete --> A
```

Chat tools available to the model:

- `updateProfile`: saves lasting preferences to memory.
- `planItinerary`: starts the background `ItineraryWorkflow`.
- `listItineraries` / `getItinerary`: reads saved trips so the model can discuss them.

The UI also calls `resetMemory` and `deleteItinerary` directly as `@callable` RPC methods on the agent.

## Project layout

```
src/server.ts    Worker entry + TripPlannerAgent (chat, tools, memory, workflow callbacks)
src/workflow.ts  ItineraryWorkflow (multi-step LLM pipeline)
src/shared.ts    Types shared by server and client, model id
src/app.tsx      Chat UI, memory panel, itinerary panel
wrangler.jsonc   AI binding, Durable Object, Workflow, static assets
```

## Run locally

Prerequisites: Node.js 22+ and a free Cloudflare account. The Workers AI binding always runs remotely, so you must be logged in. Your account also needs a `workers.dev` subdomain; register one once under **Workers & Pages** in the dashboard.

```sh
npm install
npx wrangler login
npm run dev
```

Open the URL Vite prints (usually http://localhost:5173) and try:

1. "I live in Bangalore, love street food and hiking, and travel on a moderate budget." The **What I remember** panel fills in.
2. "Plan a 4-day trip to Kyoto in April focused on temples and food." A card appears under **Itineraries** and moves through the workflow steps until it is ready.
3. Reload the page or come back later. The chat, memory, and itineraries are still there.
4. "What should I book in advance for my Kyoto trip?" The model calls `getItinerary` and answers from the saved plan.

## Deploy

```sh
npm run deploy
```

Wrangler prints the `*.workers.dev` URL.

Deployed demo: https://cf-ai-trip-planner.divyanshupremani7.workers.dev

## Notes

- Each browser gets a random traveler id (stored in `localStorage`) that selects its own agent instance. There is no authentication, so anyone who knows an id can open that agent. Add auth before using this for real data.
- Other useful scripts: `npm run types` regenerates `worker-configuration.d.ts` after you edit `wrangler.jsonc`, and `npm run typecheck` runs TypeScript.
