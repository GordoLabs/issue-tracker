import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
	impactValues,
	type SchemaImpact,
} from "../../contracts/openapi.gen.ts";
import {
	createIssue,
	type Field,
	type IssueList as List,
	listIssues,
	listUsers,
	setField,
	type User,
	type View,
} from "./api.ts";
import { IssueList, label } from "./IssueList.tsx";

const VIEWS: [View, string][] = [
	["backlog", "Backlog"],
	["assigned", "Assigned to me"],
	["reported", "Reported by me"],
];

interface Notice {
	kind: "ok" | "error";
	text: string;
}

/** Remembering who you act as is a convenience; the page works without it. */
const remembered = {
	get(): string | null {
		try {
			return localStorage.getItem("issue-tracker.user");
		} catch {
			return null;
		}
	},
	set(id: string) {
		try {
			localStorage.setItem("issue-tracker.user", id);
		} catch {}
	},
};

const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

export function App() {
	const [users, setUsers] = useState<User[]>([]);
	const [userId, setUserId] = useState("");
	const [view, setView] = useState<View>("backlog");
	const [list, setList] = useState<List | null>(null);
	const [notice, setNotice] = useState<Notice | null>(null);

	useEffect(() => {
		listUsers().then(
			(found) => {
				setUsers(found);
				const saved = remembered.get();
				setUserId(
					found.find((user) => user.id === saved)?.id ?? found[0]?.id ?? "",
				);
			},
			() =>
				setNotice({
					kind: "error",
					text: "Could not load users. Is the API running?",
				}),
		);
	}, []);

	const refresh = useCallback(async () => {
		if (!userId) return;
		try {
			setList(await listIssues(view, userId));
		} catch (error) {
			setList(null);
			setNotice({
				kind: "error",
				text: `Could not load the list: ${message(error)}`,
			});
		}
	}, [view, userId]);

	useEffect(() => {
		refresh();
	}, [refresh]);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const data = new FormData(form);
		try {
			const issue = await createIssue(userId, {
				title: String(data.get("title") ?? ""),
				description: String(data.get("description") ?? "") || null,
				impact: (data.get("impact") || null) as SchemaImpact | null,
			});
			form.reset();
			setNotice({
				kind: "ok",
				text: `Created #${issue.number}: ${issue.title}`,
			});
		} catch (error) {
			setNotice({ kind: "error", text: message(error) });
		}
		refresh();
	}

	async function change(number: number, field: Field, value: string) {
		try {
			await setField(userId, number, field, value);
			setNotice({ kind: "ok", text: `Saved ${field} on #${number}` });
		} catch (error) {
			setNotice({ kind: "error", text: `#${number}: ${message(error)}` });
		}
		// Reload either way: a rejected change must not stay on screen.
		refresh();
	}

	return (
		<>
			<header>
				<h1>Issues</h1>
				<label>
					Acting as{" "}
					<select
						value={userId}
						onChange={(event) => {
							remembered.set(event.target.value);
							setNotice(null);
							setUserId(event.target.value);
						}}
					>
						{users.map((user) => (
							<option key={user.id} value={user.id}>
								{user.name}
							</option>
						))}
					</select>
				</label>
			</header>

			<main>
				<form id="new-issue" onSubmit={submit}>
					<h2>Report an issue</h2>
					<label>
						Title
						<input name="title" required maxLength={200} autoComplete="off" />
					</label>
					<label>
						<span>
							Description <span className="hint">optional</span>
						</span>
						<textarea name="description" rows={2} maxLength={10000} />
					</label>
					<label>
						<span>
							Customer impact <span className="hint">optional</span>
						</span>
						<select name="impact" defaultValue="">
							<option value="">Not set</option>
							{impactValues.map((impact) => (
								<option key={impact} value={impact}>
									{label(impact)}
								</option>
							))}
						</select>
					</label>
					<button type="submit">Create issue</button>
				</form>

				<p
					id="notice"
					className={notice?.kind}
					aria-live="polite"
					hidden={!notice}
				>
					{notice?.text}
				</p>

				<nav id="views" aria-label="Lists">
					{VIEWS.map(([each, text]) => (
						<button
							key={each}
							type="button"
							aria-pressed={each === view}
							onClick={() => {
								setNotice(null);
								setList(null);
								setView(each);
							}}
						>
							{text}
						</button>
					))}
				</nav>

				<section id="list">
					{list && (
						<IssueList
							view={view}
							list={list}
							users={users}
							onChange={change}
						/>
					)}
				</section>
			</main>
		</>
	);
}
