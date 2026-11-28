import { createAI } from "agents/models/ai-sdk";
import {
	AgentWorkflow,
	type AgentWorkflowEvent,
	type AgentWorkflowStep,
} from "agents/workflows";
import { generateText, Output } from "ai";
import { z } from "zod";
import type { TripPlannerAgent } from "./server";
import {
	MODEL,
	type ItineraryPlan,
	type ItineraryRequest,
	type TravelerProfile,
} from "./shared";

type ItineraryParams = ItineraryRequest & { profile: TravelerProfile };

const daysSchema = z.object({
	title: z.string(),
	summary: z.string(),
	estimatedBudget: z
		.string()
		.describe("One plain-text sentence, e.g. 'About €400 per person, excluding flights'"),
	days: z.array(
		z.object({
			day: z.number().int(),
			theme: z.string(),
			morning: z.string(),
			afternoon: z.string(),
			evening: z.string(),
			food: z.string().describe("Plain text listing specific dishes or places to eat that day"),
		}),
	),
});

const tipsSchema = z.object({
	tips: z.array(z.string()).describe("5-8 short, practical tips"),
});

const llmStep = {
	retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
	timeout: "3 minutes",
} as const;

/** Multi-step, durable itinerary builder: research -> draft days -> practical tips. */
export class ItineraryWorkflow extends AgentWorkflow<TripPlannerAgent, ItineraryParams> {
	async run(event: AgentWorkflowEvent<ItineraryParams>, step: AgentWorkflowStep) {
		const { destination, days, startDate, focus, profile } = event.payload;
		const model = createAI({ binding: this.env.AI })(MODEL);

		const tripBrief = [
			`Destination: ${destination}`,
			`Length: ${days} day(s)`,
			startDate && `Start date: ${startDate}`,
			focus && `Trip focus: ${focus}`,
			`Traveler profile: ${JSON.stringify(profile)}`,
		]
			.filter(Boolean)
			.join("\n");

		await this.reportProgress({ step: "research", message: `Researching ${destination}…` });
		const research = await step.do("research destination", llmStep, async () => {
			const { text } = await generateText({
				model,
				maxOutputTokens: 1024,
				system:
					"You are a meticulous travel researcher. Write compact factual notes, not prose.",
				prompt: `${tripBrief}\n\nWrite research notes covering: neighbourhoods to base in, must-see sights, hidden gems matching the traveler's interests, local food specialities, getting around, and seasonal or safety considerations. Max 350 words.`,
			});
			return text;
		});

		await this.reportProgress({ step: "draft", message: "Drafting the day-by-day plan…" });
		const draft = await step.do("draft itinerary", llmStep, async () => {
			const { output } = await generateText({
				model,
				maxOutputTokens: 4096,
				output: Output.object({ schema: daysSchema }),
				system:
					"You are an expert travel planner. Build realistic itineraries: group nearby sights, leave breathing room, and respect the traveler's budget and constraints.",
				prompt: `${tripBrief}\n\nResearch notes:\n${research}\n\nCreate exactly ${days} day entries.`,
			});
			// Throwing makes the Workflow retry this step with a fresh generation.
			if (output.days.length < days) {
				throw new Error(`Model returned ${output.days.length} of ${days} days`);
			}
			return { ...output, days: output.days.slice(0, days) };
		});

		await this.reportProgress({ step: "tips", message: "Adding practical tips…" });
		const { tips } = await step.do("practical tips", llmStep, async () => {
			const { output } = await generateText({
				model,
				maxOutputTokens: 1024,
				output: Output.object({ schema: tipsSchema }),
				prompt: `${tripBrief}\n\nItinerary:\n${JSON.stringify(draft.days)}\n\nGive practical tips for this exact trip: bookings to make in advance, transport passes, etiquette, packing, and money-saving ideas.`,
			});
			return output;
		});

		const plan: ItineraryPlan = { ...draft, tips };
		await step.reportComplete(plan);
		return plan;
	}
}
