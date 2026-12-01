// The agent surfaces: the `issues` CLI and its MCP server, built from the
// contract by the platform's core/agent (ADR-0009, ADR-0010), and the skills
// for a person's own assistant. The tests build the binary in `cli/` and run
// it as a program; an assistant reaches its MCP server over stdio, the way a
// desktop app does.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, beforeEach, test } from "vitest";
import { parse } from "yaml";
import { DEV_USERS } from "../../deploy/dev-seed/users.ts";
import { assertInContract } from "../contract.ts";
import {
	DEV_PASSWORD,
	type Harness,
	type Issue,
	numbers,
	type Reply,
	startHarness,
	type User,
} from "../helpers.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const CRATE = here("../../cli/Cargo.toml");
const CLI = here(
	`../../cli/target/debug/issues${process.platform === "win32" ? ".exe" : ""}`,
);
const SKILLS = here("../../user-skills");
const scratch = () => mkdtempSync(join(tmpdir(), "issues-agent-"));

/** What the CLI and the MCP server were built with, as the CLI lists them. */
interface Command {
	command: string;
	tool: string;
	usage: string;
	arguments: { properties: Record<string, unknown> };
}

/** The session file `issues login` writes. */
interface Session {
	url: string;
	cookie: string;
	user: User;
}

interface Ran {
	code: number;
	// biome-ignore lint/suspicious/noExplicitAny: whatever JSON the command printed
	out: any;
	// biome-ignore lint/suspicious/noExplicitAny: the error the command printed
	error: any;
	stdout: string;
}

const json = (text: string) => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

/** Runs `issues <args>` as its own program, with one session file. */
function issues(
	sessionFile: string,
	args: string[],
	env: Record<string, string> = {},
): Promise<Ran> {
	return new Promise((resolve) => {
		execFile(
			CLI,
			args,
			{
				env: {
					PATH: process.env.PATH ?? "",
					ISSUES_SESSION_FILE: sessionFile,
					...env,
				},
			},
			(failure, stdout, stderr) =>
				resolve({
					code: failure ? Number(failure.code ?? 1) : 0,
					out: json(stdout),
					error: json(stderr)?.error,
					stdout,
				}),
		);
	});
}

interface Tools {
	names(): Promise<string[]>;
	/** Calls a tool. `data` is its structured result, `failed` its error flag. */
	call(
		name: string,
		args?: Record<string, unknown>,
		// biome-ignore lint/suspicious/noExplicitAny: whatever the tool returned
	): Promise<{ failed: boolean; data: any }>;
	close(): Promise<void>;
}

/** An assistant that started `issues mcp` itself, acting with this session file. */
async function assistant(sessionFile: string): Promise<Tools> {
	const client = new Client({ name: "test-assistant", version: "0" });
	await client.connect(
		new StdioClientTransport({
			command: CLI,
			args: ["mcp"],
			env: { PATH: process.env.PATH ?? "", ISSUES_SESSION_FILE: sessionFile },
		}),
	);
	return {
		names: async () =>
			(await client.listTools()).tools.map((tool) => tool.name),
		call: async (name, args = {}) => {
			const result = await client.callTool({ name, arguments: args });
			return {
				failed: result.isError === true,
				data: result.structuredContent,
			};
		},
		close: () => client.close(),
	};
}

let h: Harness;
/** Every command the binary offers, from `issues commands`. */
let COMMANDS: Command[];
/** One signed-in session file per development user, by user id. */
const sessionFiles = new Map<string, string>();
const fileOf = (user: User) => sessionFiles.get(user.id) ?? "";

/** The names a command takes in order before its flags: `set-status <number>`. */
const positionals = (command: Command) =>
	[...command.usage.split(" --")[0].matchAll(/<(\w+)>/g)].map(
		(match) => match[1],
	);

/** Signs in with the CLI, the way a person does, and returns the session file. */
async function login(email: string): Promise<string> {
	const file = join(scratch(), "session.json");
	const ran = await issues(file, ["login", "--url", h.url, "--email", email], {
		ISSUES_PASSWORD: DEV_PASSWORD,
	});
	assert.equal(ran.code, 0, ran.stdout);
	return file;
}

beforeAll(async () => {
	// The binary embeds the contract and the skills, so it is rebuilt from
	// them here. Cargo does nothing when neither has changed.
	execFileSync(
		"cargo",
		["build", "--quiet", "--locked", "--manifest-path", CRATE],
		{
			stdio: ["ignore", "inherit", "inherit"],
		},
	);
	COMMANDS = JSON.parse(
		execFileSync(CLI, ["commands"], { encoding: "utf8" }),
	).commands;
	h = await startHarness();
	const users = [h.reporter, h.triager, h.productManager, h.assignee];
	for (const [index, user] of users.entries()) {
		sessionFiles.set(user.id, await login(DEV_USERS[index].email));
	}
}, 300_000);
afterAll(() => h?.close());
beforeEach(() => h.reset());

const backlogNumbers = async () =>
	numbers((await h.as(h.productManager).get("/api/issues/backlog")).body);

/** `createIssue` as a tool is named `create_issue`. */
const snake = (id: string) =>
	id.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** Every operation the contract lets an agent use, by operationId. */
function contractOperations(): string[] {
	const contract = parse(
		readFileSync(here("../../contracts/openapi.yaml"), "utf8"),
	) as { paths: Record<string, Record<string, Record<string, unknown>>> };
	return Object.values(contract.paths).flatMap((item) =>
		Object.values(item)
			.filter((operation) => operation["x-agent"] !== false)
			.map((operation) => String(operation.operationId)),
	);
}

test("[ISSUES-R021] every operation of the contract is one MCP tool and one command", async () => {
	const expected = contractOperations();
	assert.ok(expected.includes("createIssue"));
	assert.deepEqual(
		COMMANDS.map((each) => each.tool),
		expected.map(snake),
	);
	assert.deepEqual(
		COMMANDS.map((each) => each.command),
		expected.map((id) => snake(id).replaceAll("_", "-")),
	);

	const tools = await assistant(fileOf(h.reporter));
	assert.deepEqual(
		await tools.names(),
		COMMANDS.map((each) => each.tool),
	);
	await tools.close();

	// The liveness probe is marked `x-agent: false`, so it is offered nowhere.
	assert.ok(
		!(await issues(fileOf(h.reporter), ["help"])).stdout.includes("health"),
	);
});

test("[ISSUES-R021] a tool and a command return what the API returns", async () => {
	const tools = await assistant(fileOf(h.reporter));
	const created = await tools.call("create_issue", {
		title: "  Checkout button unresponsive on mobile  ",
		impact: "high",
	});
	assert.equal(created.failed, false);
	assertInContract("POST", "/api/issues", 201, created.data);
	assert.equal(created.data.title, "Checkout button unresponsive on mobile");
	assert.equal(created.data.impact, "high");

	const fromApi = (await h.as(h.reporter).get("/api/issues/backlog")).body;
	assert.deepEqual((await tools.call("list_backlog")).data, fromApi);
	const fromCommand = await issues(fileOf(h.reporter), ["list-backlog"]);
	assert.equal(fromCommand.code, 0);
	assert.deepEqual(fromCommand.out, fromApi);
	await tools.close();
});

test("[ISSUES-R021] a team works an issue from report to done without the screen", async () => {
	const reported = await issues(fileOf(h.reporter), [
		"create-issue",
		"--title",
		"Typo on pricing page",
		"--impact",
		"low",
	]);
	assert.equal(reported.code, 0);
	const number: number = reported.out.number;

	const triager = await assistant(fileOf(h.triager));
	assert.equal(
		(await triager.call("set_effort", { number, effort: "small" })).data.effort,
		"small",
	);

	const prioritized = await issues(fileOf(h.productManager), [
		"set-priority",
		String(number),
		"--priority",
		"urgent",
	]);
	assert.equal(prioritized.out.priority, "urgent");

	const assignee = await assistant(fileOf(h.assignee));
	const early = await assignee.call("set_status", {
		number,
		status: "in_progress",
	});
	assert.equal(early.failed, true);
	assert.equal(early.data.error.code, "unassigned");

	const { users } = (await triager.call("list_users")).data;
	const owner = users.find((user: User) => user.id === h.assignee.id);
	const assigned = await triager.call("assign_issue", {
		number,
		assignee: owner.id,
	});
	assert.deepEqual(assigned.data.assignee, h.assignee);

	const mine = (await assignee.call("list_assigned_to_me")).data;
	assert.deepEqual(numbers(mine), [number]);
	await assignee.call("set_status", { number, status: "in_progress" });
	const done = await issues(fileOf(h.assignee), [
		"set-status",
		String(number),
		"--status",
		"done",
	]);
	assert.equal(done.out.status, "done");

	assert.deepEqual(await backlogNumbers(), []);
	const theirs = await issues(fileOf(h.reporter), ["list-reported-by-me"]);
	assert.equal(theirs.out.issues[0].status, "done");
	await triager.close();
	await assignee.close();
});

test("[ISSUES-R022] an assistant that starts the server acts as the person who signed in", async () => {
	const tools = await assistant(fileOf(h.triager));
	const created = await tools.call("create_issue", {
		title: "Logged by Tariq",
	});
	await tools.close();
	assert.equal(created.failed, false);
	assert.deepEqual(created.data.reporter, h.triager);

	const fromCommand = await issues(fileOf(h.assignee), [
		"create-issue",
		"--title",
		"Logged by Asha",
	]);
	assert.deepEqual(fromCommand.out.reporter, h.assignee);
	const who = await issues(fileOf(h.assignee), ["whoami"]);
	assert.equal(who.out.user.id, h.assignee.id);
});

test("[ISSUES-R022] with nobody signed in, every tool and command is refused and nothing changes", async () => {
	await h.as(h.reporter).post("/api/issues", { title: "Already here" });
	const nobody = join(scratch(), "session.json");
	const tools = await assistant(nobody);
	const args: Record<string, unknown> = {
		number: 1,
		title: "Sneaked in",
		effort: "small",
		priority: "urgent",
		status: "done",
		assignee: h.assignee.id,
	};
	for (const command of COMMANDS) {
		const wanted = Object.fromEntries(
			Object.keys(command.arguments.properties)
				.filter((name) => name in args)
				.map((name) => [name, args[name]]),
		);
		const result = await tools.call(command.tool, wanted);
		assert.equal(result.failed, true, command.tool);
		assert.equal(result.data.error.code, "unauthenticated", command.tool);
		assert.match(result.data.error.message, /issues login/);

		const inPath = positionals(command);
		const ran = await issues(nobody, [
			command.command,
			...inPath.map((name) => String(wanted[name])),
			...Object.entries(wanted)
				.filter(([name]) => !inPath.includes(name))
				.flatMap(([name, value]) => [`--${name}`, String(value)]),
		]);
		assert.equal(ran.code, 3, command.command);
		assert.equal(ran.error.code, "unauthenticated", command.command);
	}
	await tools.close();

	const [issue] = (await h.as(h.reporter).get("/api/issues/backlog")).body
		.issues as Issue[];
	assert.deepEqual(await backlogNumbers(), [1]);
	assert.equal(issue.priority, null);
	assert.equal(issue.effort, null);
	assert.equal(issue.assignee, null);
	assert.equal(issue.status, "open");
});

test("[ISSUES-R022] a session that was signed out is refused", async () => {
	const file = await login(DEV_USERS[0].email);
	const session: Session = JSON.parse(readFileSync(file, "utf8"));
	await h.signOut(session.cookie);

	const tools = await assistant(file);
	const result = await tools.call("create_issue", { title: "Too late" });
	await tools.close();
	assert.equal(result.failed, true);
	assert.equal(result.data.error.code, "unauthenticated");
	assert.equal((await issues(file, ["list-backlog"])).code, 3);
	assert.equal((await issues(file, ["whoami"])).code, 3);
	assert.deepEqual(await backlogNumbers(), []);
});

test("[ISSUES-R023] a refusal reaches the assistant as the API wrote it", async () => {
	await h.as(h.reporter).post("/api/issues", { title: "Needs a priority" });
	const tools = await assistant(fileOf(h.productManager));
	const api = h.as(h.productManager, { checkContract: false });

	const refusals: [
		string,
		Record<string, unknown>,
		string[],
		() => Promise<Reply>,
		number,
	][] = [
		[
			"set_priority",
			{ number: 1, priority: "soon" },
			["set-priority", "1", "--priority", "soon"],
			() => api.put("/api/issues/1/priority", { priority: "soon" }),
			422,
		],
		[
			"set_priority",
			{ number: 999, priority: "low" },
			["set-priority", "999", "--priority", "low"],
			() => api.put("/api/issues/999/priority", { priority: "low" }),
			404,
		],
		[
			"set_status",
			{ number: 1, status: "in_progress" },
			["set-status", "1", "--status", "in_progress"],
			() => api.put("/api/issues/1/status", { status: "in_progress" }),
			409,
		],
		[
			"create_issue",
			{ title: "   " },
			["create-issue", "--title", "   "],
			() => api.post("/api/issues", { title: "   " }),
			422,
		],
	];
	for (const [tool, args, command, direct, status] of refusals) {
		const fromApi = await direct();
		assert.equal(fromApi.status, status, tool);
		assert.ok(fromApi.body.error.message.length > 0);

		const result = await tools.call(tool, args);
		assert.equal(result.failed, true, tool);
		assert.deepEqual(result.data, fromApi.body, tool);

		const ran = await issues(fileOf(h.productManager), command);
		assert.equal(ran.code, 1, tool);
		assert.deepEqual(ran.error, fromApi.body.error, tool);
	}
	await tools.close();
	assert.deepEqual(await backlogNumbers(), [1]);
});

test("[ISSUES-R023] a missing argument is named before the API is asked", async () => {
	const tools = await assistant(fileOf(h.reporter));
	const result = await tools.call("create_issue", { impact: "high" });
	assert.equal(result.failed, true);
	assert.match(result.data.error.message, /"title"/);
	const unknown = await tools.call("create_issue", { title: "x", owner: "me" });
	assert.equal(unknown.failed, true);
	assert.match(unknown.data.error.message, /"owner"/);
	await tools.close();

	const ran = await issues(fileOf(h.reporter), [
		"set-status",
		"--status",
		"done",
	]);
	assert.equal(ran.code, 2);
	assert.match(ran.error.message, /set-status <number> --status/);
	assert.deepEqual(await backlogNumbers(), []);
});

test("[ISSUES-R024] signing in keeps the session private and never keeps the password", async () => {
	const file = await login(DEV_USERS[1].email);
	if (process.platform !== "win32") {
		assert.equal(statSync(file).mode & 0o777, 0o600);
	}
	const saved = readFileSync(file, "utf8");
	assert.ok(!saved.includes(DEV_PASSWORD));
	const session: Session = JSON.parse(saved);
	assert.equal(session.user.id, h.triager.id);
	assert.equal(session.url, h.url);

	const wrong = join(scratch(), "session.json");
	const refused = await issues(
		wrong,
		["login", "--url", h.url, "--email", DEV_USERS[1].email],
		{ ISSUES_PASSWORD: "not the password" },
	);
	assert.equal(refused.code, 3);
	assert.ok(!existsSync(wrong));

	// With no terminal and no ISSUES_PASSWORD there is nobody to ask, so an
	// agent cannot be handed the password by running the command itself.
	const unattended = await issues(wrong, [
		"login",
		"--url",
		h.url,
		"--email",
		DEV_USERS[1].email,
	]);
	assert.equal(unattended.code, 2);
	assert.ok(!existsSync(wrong));
});

test("[ISSUES-R024] signing out ends the session and removes it", async () => {
	const file = await login(DEV_USERS[2].email);
	const { cookie }: Session = JSON.parse(readFileSync(file, "utf8"));
	assert.equal(
		(await h.withCookie(cookie).get("/api/issues/backlog")).status,
		200,
	);

	assert.equal((await issues(file, ["logout"])).code, 0);
	assert.ok(!existsSync(file));
	assert.equal(
		(await h.withCookie(cookie).get("/api/issues/backlog")).status,
		401,
	);
});

interface Skill {
	directory: string;
	name: string;
	description: string;
	persona: string;
	tools: string[];
}

const skills = (): Skill[] =>
	readdirSync(SKILLS, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => {
			const source = readFileSync(join(SKILLS, entry.name, "SKILL.md"), "utf8");
			const front = parse(source.split("---")[1]) as {
				name: string;
				description: string;
				metadata: { persona: string; tools: string };
			};
			return {
				directory: entry.name,
				name: front.name,
				description: front.description,
				persona: front.metadata.persona,
				tools: front.metadata.tools.split(",").map((tool) => tool.trim()),
			};
		});

test("[ISSUES-R025] every persona has a skill, and a skill names only tools that exist", () => {
	const personas = readdirSync(here("../../personas")).map((file) =>
		file.replace(/\.md$/, ""),
	);
	const all = skills();
	assert.deepEqual(
		all.map((skill) => skill.persona).sort(),
		[...personas].sort(),
	);
	const tools = COMMANDS.map((each) => each.tool);
	for (const skill of all) {
		assert.equal(skill.name, skill.directory);
		assert.ok(skill.description.length > 40, skill.name);
		assert.ok(skill.tools.length > 0, skill.name);
		for (const tool of skill.tools) {
			assert.ok(tools.includes(tool), `${skill.name} names ${tool}`);
		}
		// Every tool a skill's text mentions is one it declares.
		const text = readFileSync(
			join(SKILLS, skill.directory, "SKILL.md"),
			"utf8",
		);
		for (const tool of tools) {
			if (text.includes(`\`${tool}\``)) {
				assert.ok(skill.tools.includes(tool), `${skill.name} uses ${tool}`);
			}
		}
	}
	// Only the product manager's skill may set a priority (ISSUES-R007).
	assert.deepEqual(
		all
			.filter((skill) => skill.tools.includes("set_priority"))
			.map((s) => s.persona),
		["PRODUCT-MANAGER"],
	);
});

test("[ISSUES-R025] the skills install into an assistant's skills directory", async () => {
	const listed = await issues(fileOf(h.reporter), ["skills"]);
	assert.deepEqual(
		listed.out.skills.map((skill: { name: string }) => skill.name).sort(),
		skills()
			.map((skill) => skill.name)
			.sort(),
	);

	const target = scratch();
	const ran = await issues(fileOf(h.reporter), ["skills", "--install", target]);
	assert.equal(ran.code, 0);
	for (const skill of skills()) {
		assert.equal(
			readFileSync(join(target, skill.name, "SKILL.md"), "utf8"),
			readFileSync(join(SKILLS, skill.directory, "SKILL.md"), "utf8"),
		);
	}
});
