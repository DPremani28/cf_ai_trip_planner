import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import { callable, routeAgentRequest } from "agents";
import { createAI } from "agents/models/ai-sdk";
import type { DefaultProgress } from "agents/workflows";
import {
	convertToModelMessages,
	pruneMessages,
	stepCountIs,
	streamText,
	tool,
} from "ai";
import { z } from "zod";
import {
	INITIAL_STATE,
	MODEL,
	type Itinerary,
	type ItineraryPlan,
	type ItineraryRequest,
	type TripState,
} from "./shared";

export { ItineraryWorkflow } from "./workflow";

const unique = (values: string[]) => [
	...new Map(values.map((v) => [v.trim().toLowerCase(), v.trim()])).values(),
];

export class TripPlannerAgent extends AIChatAgent<Env, TripState> {
	initialState: TripState = INITIAL_STATE;

	async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
		const ai = createAI({ binding: this.env.AI });

		const result = streamText({
			model: ai(MODEL),
			system: this.systemPrompt(),
			messages: pruneMessages({
				messages: await convertToModelMessages(this.messages),
				toolCalls: "before-last-2-messages",
			}),
			tools: this.tools(),
			maxOutputTokens: 1024,
			stopWhen: stepCountIs(5),
			abortSignal: options?.abortSignal,
		});

		return result.toUIMessageStreamResponse();
	}

	private systemPrompt() {
		const { profile, itineraries } = this.state;
		const trips = itineraries
			.slice(0, 10)
			.map((t) => `- ${t.id}: ${t.days}-day trip to ${t.destination} (${t.status})`)
			.join("\n");

		return `You are Wayfinder, a friendly and practical AI travel planner.

Today's date is ${new Date().toISOString().slice(0, 10)}.

What you remember about this traveler (long-term memory):
${JSON.stringify(profile, null, 2)}

Itineraries already created for this traveler:
${trips || "(none yet)"}

How to behave:
- Whenever the traveler reveals a lasting preference (home city, budget, travel style, interests, dietary or accessibility needs), call updateProfile to remember it.
- Before planning, make sure you know the destination and number of days. Ask a short follow-up question if either is missing.
- To build an itinerary, call planItinerary. It runs in the background; tell the traveler it will appear in the "Itineraries" panel in a minute or so. Do not write the full itinerary yourself.
- To discuss or tweak a finished itinerary, call getItinerary first. To change it substantially, start a new planItinerary with an updated focus.
- Keep replies concise and conversational. Never invent tool results.`;
	}

	private tools() {
		return {
			updateProfile: tool({
				description:
					"Remember the traveler's long-term preferences. Only include fields the traveler just told you about.",
				inputSchema: z.object({
					homeCity: z.string().max(100).optional(),
					budget: z.enum(["budget", "moderate", "luxury"]).optional(),
					travelStyle: z
						.string()
						.max(100)
						.optional()
						.describe("e.g. relaxed, fast-paced, adventurous"),
					interests: z
						.array(z.string().max(60))
						.max(10)
						.optional()
						.describe("Interests to add, e.g. food, hiking, museums"),
					notes: z
						.array(z.string().max(200))
						.max(5)
						.optional()
						.describe("Other constraints, e.g. vegetarian, travels with kids"),
				}),
				execute: async (input) => {
					const current = this.state.profile;
					const profile = {
						...current,
						...(input.homeCity && { homeCity: input.homeCity }),
						...(input.budget && { budget: input.budget }),
						...(input.travelStyle && { travelStyle: input.travelStyle }),
						interests: unique([...current.interests, ...(input.interests ?? [])]),
						notes: unique([...current.notes, ...(input.notes ?? [])]),
					};
					this.setState({ ...this.state, profile });
					return { saved: true, profile };
				},
			}),

			planItinerary: tool({
				description:
					"Start a background workflow that researches a destination and builds a day-by-day itinerary using the traveler's saved preferences.",
				inputSchema: z.object({
					destination: z.string().min(2).max(100),
					days: z.coerce.number().int().min(1).max(14),
					startDate: z.string().max(40).optional().describe("Approximate start date, if known"),
					focus: z
						.string()
						.max(300)
						.optional()
						.describe("Anything specific for this trip, e.g. 'food and nightlife'"),
				}),
				execute: async (input) => {
					const itinerary = await this.startItinerary(input);
					return {
						id: itinerary.id,
						status: itinerary.status,
						error: itinerary.error,
					};
				},
			}),

			listItineraries: tool({
				description: "List the traveler's itineraries and their status.",
				inputSchema: z.object({}),
				execute: async () =>
					this.state.itineraries.map(({ id, destination, days, status }) => ({
						id,
						destination,
						days,
						status,
					})),
			}),

			getItinerary: tool({
				description: "Get the full details of one itinerary by id.",
				inputSchema: z.object({ id: z.string() }),
				execute: async ({ id }) =>
					this.state.itineraries.find((t) => t.id === id) ?? {
						error: `No itinerary with id ${id}`,
					},
			}),
		};
	}

	private async startItinerary(request: ItineraryRequest): Promise<Itinerary> {
		// Pre-assign the id so workflow callbacks can never arrive before the state entry exists.
		const id = crypto.randomUUID();
		const itinerary: Itinerary = {
			...request,
			id,
			status: "planning",
			progress: "Queued",
			createdAt: new Date().toISOString(),
		};
		this.setState({
			...this.state,
			itineraries: [itinerary, ...this.state.itineraries],
		});

		try {
			await this.runWorkflow(
				"ITINERARY_WORKFLOW",
				{ ...request, profile: this.state.profile },
				{ id, agentBinding: "TripPlannerAgent", metadata: { destination: request.destination } },
			);
			return itinerary;
		} catch (err) {
			const error = err instanceof Error ? err.message : String(err);
			this.updateItinerary(id, { status: "failed", error, progress: undefined });
			return { ...itinerary, status: "failed", error };
		}
	}

	private updateItinerary(id: string, patch: Partial<Itinerary>) {
		this.setState({
			...this.state,
			itineraries: this.state.itineraries.map((t) =>
				t.id === id ? { ...t, ...patch } : t,
			),
		});
	}

	async onWorkflowProgress(_workflowName: string, workflowId: string, progress: unknown) {
		this.updateItinerary(workflowId, { progress: (progress as DefaultProgress).message });
	}

	async onWorkflowComplete(_workflowName: string, workflowId: string, result?: unknown) {
		this.updateItinerary(workflowId, {
			status: "ready",
			progress: undefined,
			plan: result as ItineraryPlan,
		});
	}

	async onWorkflowError(_workflowName: string, workflowId: string, error: string) {
		this.updateItinerary(workflowId, { status: "failed", progress: undefined, error });
	}

	@callable()
	deleteItinerary(id: string) {
		this.setState({
			...this.state,
			itineraries: this.state.itineraries.filter((t) => t.id !== id),
		});
	}

	@callable()
	resetMemory() {
		this.setState({ ...this.state, profile: INITIAL_STATE.profile });
	}
}

export default {
	async fetch(request: Request, env: Env) {
		return (
			(await routeAgentRequest(request, env)) ??
			new Response("Not found", { status: 404 })
		);
	},
} satisfies ExportedHandler<Env>;
