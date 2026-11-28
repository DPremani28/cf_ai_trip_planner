export const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export type Budget = "budget" | "moderate" | "luxury";

export type TravelerProfile = {
	homeCity?: string;
	budget?: Budget;
	travelStyle?: string;
	interests: string[];
	notes: string[];
};

export type ItineraryRequest = {
	destination: string;
	days: number;
	startDate?: string;
	focus?: string;
};

export type ItineraryDay = {
	day: number;
	theme: string;
	morning: string;
	afternoon: string;
	evening: string;
	food: string;
};

export type ItineraryPlan = {
	title: string;
	summary: string;
	days: ItineraryDay[];
	estimatedBudget: string;
	tips: string[];
};

export type Itinerary = ItineraryRequest & {
	id: string;
	status: "planning" | "ready" | "failed";
	progress?: string;
	error?: string;
	createdAt: string;
	plan?: ItineraryPlan;
};

export type TripState = {
	profile: TravelerProfile;
	itineraries: Itinerary[];
};

export const INITIAL_STATE: TripState = {
	profile: { interests: [], notes: [] },
	itineraries: [],
};
