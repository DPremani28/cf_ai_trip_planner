import { useAgentChat } from "@cloudflare/ai-chat/react";
import { useAgent } from "agents/react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Itinerary, TravelerProfile, TripState } from "./shared";

const STARTERS = [
	"I live in Bangalore, love street food and hiking, and travel on a moderate budget.",
	"Plan a 4-day trip to Kyoto in April focused on temples and food.",
	"What itineraries have you made for me so far?",
];

function getTravelerId() {
	const key = "wayfinder-traveler-id";
	let id = localStorage.getItem(key);
	if (!id) {
		id = crypto.randomUUID();
		localStorage.setItem(key, id);
	}
	return id;
}

export default function App() {
	const [travelerId] = useState(getTravelerId);
	const agent = useAgent<TripState>({ agent: "TripPlannerAgent", name: travelerId });
	const { messages, sendMessage, clearHistory, status, stop } = useAgentChat({ agent });
	const [input, setInput] = useState("");
	const bottomRef = useRef<HTMLDivElement>(null);
	const busy = status === "submitted" || status === "streaming";

	useEffect(() => {
		bottomRef.current?.scrollIntoView({ behavior: "smooth" });
	}, [messages]);

	const send = (text: string) => {
		if (!text.trim() || busy) return;
		sendMessage({ text: text.trim() });
		setInput("");
	};

	const onSubmit = (e: FormEvent) => {
		e.preventDefault();
		send(input);
	};

	return (
		<div className="layout">
			<main className="chat">
				<header>
					<h1>Wayfinder</h1>
					<span className="subtitle">AI trip planner · Llama 3.3 on Workers AI</span>
					<button className="ghost" onClick={clearHistory} disabled={busy}>
						Clear chat
					</button>
				</header>

				<div className="messages">
					{messages.length === 0 && (
						<div className="empty">
							<p>Tell me about yourself and where you want to go. Try:</p>
							{STARTERS.map((s) => (
								<button key={s} className="starter" onClick={() => send(s)}>
									{s}
								</button>
							))}
						</div>
					)}

					{messages.map((msg) => (
						<div key={msg.id} className={`bubble ${msg.role}`}>
							{msg.parts.map((part, i) => {
								if (part.type === "text") {
									return <p key={i}>{part.text}</p>;
								}
								if (part.type.startsWith("tool-")) {
									return (
										<span key={i} className="tool-chip">
											{part.type.slice(5)}
										</span>
									);
								}
								return null;
							})}
						</div>
					))}
					{status === "submitted" && <div className="bubble assistant typing">Thinking…</div>}
					<div ref={bottomRef} />
				</div>

				<form onSubmit={onSubmit}>
					<input
						value={input}
						onChange={(e) => setInput(e.target.value)}
						placeholder="Where do you want to go?"
						aria-label="Message"
					/>
					{busy ? (
						<button type="button" onClick={stop}>
							Stop
						</button>
					) : (
						<button type="submit" disabled={!input.trim()}>
							Send
						</button>
					)}
				</form>
			</main>

			<aside>
				<ProfilePanel
					profile={agent.state?.profile}
					onReset={() => agent.call("resetMemory")}
				/>
				<section>
					<h2>Itineraries</h2>
					{!agent.state?.itineraries.length && (
						<p className="muted">Ask for a trip and it will be built here in the background.</p>
					)}
					{agent.state?.itineraries.map((trip) => (
						<ItineraryCard
							key={trip.id}
							trip={trip}
							onDelete={() => agent.call("deleteItinerary", [trip.id])}
						/>
					))}
				</section>
			</aside>
		</div>
	);
}

function ProfilePanel({
	profile,
	onReset,
}: {
	profile?: TravelerProfile;
	onReset: () => void;
}) {
	const rows: [string, string | undefined][] = [
		["Home", profile?.homeCity],
		["Budget", profile?.budget],
		["Style", profile?.travelStyle],
		["Interests", profile?.interests.join(", ")],
		["Notes", profile?.notes.join("; ")],
	];
	const known = rows.filter(([, v]) => v);

	return (
		<section>
			<h2>
				What I remember
				{known.length > 0 && (
					<button className="ghost small" onClick={onReset}>
						Forget
					</button>
				)}
			</h2>
			{known.length === 0 ? (
				<p className="muted">Nothing yet. Share your preferences in the chat.</p>
			) : (
				<dl>
					{known.map(([k, v]) => (
						<div key={k}>
							<dt>{k}</dt>
							<dd>{v}</dd>
						</div>
					))}
				</dl>
			)}
		</section>
	);
}

function ItineraryCard({ trip, onDelete }: { trip: Itinerary; onDelete: () => void }) {
	return (
		<details className={`trip ${trip.status}`}>
			<summary>
				<strong>{trip.plan?.title ?? `${trip.days} days in ${trip.destination}`}</strong>
				<span className="badge">{trip.status === "planning" ? trip.progress ?? "planning" : trip.status}</span>
			</summary>

			{trip.status === "failed" && <p className="error">{trip.error}</p>}

			{trip.plan && (
				<div className="plan">
					<p>{trip.plan.summary}</p>
					<p className="muted">Estimated budget: {trip.plan.estimatedBudget}</p>
					{trip.plan.days.map((d) => (
						<div key={d.day} className="day">
							<h3>
								Day {d.day}: {d.theme}
							</h3>
							<ul>
								<li><b>Morning:</b> {d.morning}</li>
								<li><b>Afternoon:</b> {d.afternoon}</li>
								<li><b>Evening:</b> {d.evening}</li>
								<li><b>Eat:</b> {d.food}</li>
							</ul>
						</div>
					))}
					{trip.plan.tips.length > 0 && (
						<>
							<h3>Tips</h3>
							<ul>
								{trip.plan.tips.map((t) => (
									<li key={t}>{t}</li>
								))}
							</ul>
						</>
					)}
				</div>
			)}

			{trip.status !== "planning" && (
				<button className="ghost small" onClick={onDelete}>
					Delete
				</button>
			)}
		</details>
	);
}
