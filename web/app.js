// @ts-check
import { escapeHtml, renderList } from "./view.js";

/** @typedef {import("./view.js").View} View */

/** @type {Record<View, string>} */
const ENDPOINTS = {
	backlog: "/api/issues/backlog",
	assigned: "/api/issues/assigned-to-me",
	reported: "/api/issues/reported-by-me",
};

/** @template {Element} T @param {string} selector @returns {T} */
const $ = (selector) => /** @type {T} */ (document.querySelector(selector));

/** @type {HTMLSelectElement} */
const userSelect = $("#current-user");
/** @type {HTMLFormElement} */
const form = $("#new-issue");
/** @type {HTMLElement} */
const notice = $("#notice");
/** @type {HTMLElement} */
const listEl = $("#list");
/** @type {HTMLElement} */
const views = $("#views");

/** @type {import("./view.js").User[]} */
let users = [];
/** @type {View} */
let view = "backlog";

/** Remembering who you act as is a convenience; the page works without it. */
const remembered = {
	get() {
		try {
			return localStorage.getItem("issue-tracker.user");
		} catch {
			return null;
		}
	},
	/** @param {string} id */
	set(id) {
		try {
			localStorage.setItem("issue-tracker.user", id);
		} catch {}
	},
};

/**
 * Calls the API as the selected user. Rejects with the API's own message.
 * @param {string} path
 * @param {{ method?: string, body?: unknown }} [options]
 */
async function api(path, { method = "GET", body } = {}) {
	const response = await fetch(path, {
		method,
		headers: {
			"x-user-id": userSelect.value,
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await response.json();
	if (!response.ok) throw new Error(data.error?.message ?? response.statusText);
	return data;
}

/** @param {string} message @param {"ok" | "error"} kind */
function say(message, kind) {
	notice.textContent = message;
	notice.className = kind;
	notice.hidden = message === "";
}

async function refresh() {
	for (const button of views.querySelectorAll("button")) {
		button.setAttribute("aria-pressed", String(button.dataset.view === view));
	}
	try {
		listEl.innerHTML = renderList(view, await api(ENDPOINTS[view]), users);
	} catch (error) {
		listEl.innerHTML = "";
		say(
			`Could not load the list: ${/** @type {Error} */ (error).message}`,
			"error",
		);
	}
}

views.addEventListener("click", (event) => {
	const button = /** @type {HTMLElement} */ (event.target).closest("button");
	if (!button?.dataset.view) return;
	view = /** @type {View} */ (button.dataset.view);
	say("", "ok");
	refresh();
});

userSelect.addEventListener("change", () => {
	remembered.set(userSelect.value);
	say("", "ok");
	refresh();
});

form.addEventListener("submit", async (event) => {
	event.preventDefault();
	const data = new FormData(form);
	try {
		const issue = await api("/api/issues", {
			method: "POST",
			body: {
				title: data.get("title"),
				description: data.get("description") || null,
				impact: data.get("impact") || null,
			},
		});
		form.reset();
		say(`Created #${issue.number}: ${issue.title}`, "ok");
	} catch (error) {
		say(/** @type {Error} */ (error).message, "error");
	}
	refresh();
});

// Every select in a list saves one field of one issue.
listEl.addEventListener("change", async (event) => {
	const select = /** @type {HTMLSelectElement} */ (event.target);
	const { number, field } = select.dataset;
	if (!number || !field) return;
	try {
		await api(`/api/issues/${number}/${field}`, {
			method: "PUT",
			body: { [field]: select.value },
		});
		say(`Saved ${field} on #${number}`, "ok");
	} catch (error) {
		say(`#${number}: ${/** @type {Error} */ (error).message}`, "error");
	}
	// Reload either way: a rejected change must not stay on screen.
	refresh();
});

async function start() {
	try {
		const response = await fetch("/api/users");
		users = (await response.json()).users;
	} catch {
		say("Could not load users. Is the API running?", "error");
		return;
	}
	userSelect.innerHTML = users
		.map(
			(user) =>
				`<option value="${escapeHtml(user.id)}">${escapeHtml(user.name)}</option>`,
		)
		.join("");
	const saved = remembered.get();
	if (saved && users.some((user) => user.id === saved))
		userSelect.value = saved;
	refresh();
}

start();
