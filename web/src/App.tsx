import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
	impactValues,
	type SchemaImpact,
} from "../../contracts/openapi.gen.ts";
import {
	createIssue,
	currentUser,
	type Field,
	type IssueList as List,
	listIssues,
	listUsers,
	setField,
	signIn,
	signOut,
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

const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

export function App() {
	/** `undefined` until we know whether anyone is signed in. */
	const [me, setMe] = useState<User | null | undefined>(undefined);
	const [users, setUsers] = useState<User[]>([]);
	const [view, setView] = useState<View>("backlog");
	const [list, setList] = useState<List | null>(null);
	const [notice, setNotice] = useState<Notice | null>(null);

	useEffect(() => {
		currentUser().then(setMe, () => {
			setMe(null);
			setNotice({ kind: "error", text: "Is the API running?" });
		});
	}, []);

	useEffect(() => {
		if (!me) return;
		listUsers().then(setUsers, (error) =>
			setNotice({
				kind: "error",
				text: `Could not load users: ${message(error)}`,
			}),
		);
	}, [me]);

	const refresh = useCallback(async () => {
		if (!me) return;
		try {
			setList(await listIssues(view));
		} catch (error) {
			setList(null);
			setNotice({
				kind: "error",
				text: `Could not load the list: ${message(error)}`,
			});
		}
	}, [view, me]);

	useEffect(() => {
		refresh();
	}, [refresh]);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const data = new FormData(form);
		try {
			const issue = await createIssue({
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
			await setField(number, field, value);
			setNotice({ kind: "ok", text: `Saved ${field} on #${number}` });
		} catch (error) {
			setNotice({ kind: "error", text: `#${number}: ${message(error)}` });
		}
		// Reload either way: a rejected change must not stay on screen.
		refresh();
	}

	async function submitSignIn(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		try {
			setMe(
				await signIn(
					String(data.get("email") ?? ""),
					String(data.get("password") ?? ""),
				),
			);
			setNotice(null);
		} catch (error) {
			setNotice({ kind: "error", text: message(error) });
		}
	}

	async function leave() {
		try {
			await signOut();
		} catch (error) {
			setNotice({ kind: "error", text: message(error) });
			return;
		}
		setMe(null);
		setUsers([]);
		setList(null);
		setNotice(null);
	}

	if (me === undefined) return null;

	if (me === null) {
		return (
			<>
				<header>
					<h1>Issues</h1>
				</header>
				<main>
					{/* Keyed, so React never reuses its inputs for the other form. */}
					<form key="sign-in" id="sign-in" onSubmit={submitSignIn}>
						<h2>Sign in</h2>
						<label>
							Email
							<input
								name="email"
								type="email"
								required
								autoComplete="username"
							/>
						</label>
						<label>
							Password
							<input
								name="password"
								type="password"
								required
								autoComplete="current-password"
							/>
						</label>
						<button type="submit">Sign in</button>
					</form>
					<p
						id="notice"
						className={notice?.kind}
						aria-live="polite"
						hidden={!notice}
					>
						{notice?.text}
					</p>
				</main>
			</>
		);
	}

	return (
		<>
			<header>
				<h1>Issues</h1>
				<span id="who">
					{me.name}{" "}
					<button type="button" onClick={leave}>
						Sign out
					</button>
				</span>
			</header>

			<main>
				<form key="new-issue" id="new-issue" onSubmit={submit}>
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
