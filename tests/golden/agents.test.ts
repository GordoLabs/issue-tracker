// The agent surfaces: the MCP server, the `issues` CLI and the skills for a
// person's own assistant. The CLI is run as a program, and the MCP server is
// reached the way an assistant reaches it, over stdio and in memory.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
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
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, beforeEach, test } from "vitest";
import { parse } from "yaml";
import { DEV_USERS } from "../../deploy/dev-seed/users.ts";
import { createMcpServer } from "../../src/agent/mcp.ts";
import {
	commandName,
	OPERATIONS,
	toolName,
} from "../../src/agent/operations.ts";
import { call, type Session } from "../../src/agent/session.ts";
import { assertInContract } from "../contract.ts";
import {
	DEV_PASSWORD,
	type Harness,
	type Issue,
	numbers,
	startHarness,
	type User,
} from "../helpers.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const CLI = here("../../src/agent/cli.ts");
const SKILLS = here("../../user-skills");
const scratch = () => mkdtempSync(join(tmpdir(), "issues-agent-"));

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
			process.execPath,
			[CLI, ...args],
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

const toolsOf = (client: Client): Tools => ({
	names: async () => (await client.listTools()).tools.map((tool) => tool.name),
	call: async (name, args = {}) => {
		const result = await client.callTool({ name, arguments: args });
		return { failed: result.isError === true, data: result.structuredContent };
	},
	close: () => client.close(),
});

/** An assistant connected to the MCP server, acting with this session. */
async function assistant(session: Session | null): Promise<Tools> {
	const [near, far] = InMemoryTransport.createLinkedPair();
	const server = createMcpServer((operation, args) =>
		call(session, operation, args),
	);
	await server.connect(far);
	const client = new Client({ name: "test-assistant", version: "0" });
	await client.connect(near);
	return toolsOf(client);
}

/** An assistant that started `issues mcp` itself, as a desktop app does. */
async function assistantOverStdio(sessionFile: string): Promise<Tools> {
	const client = new Client({ name: "test-assistant", version: "0" });
	await client.connect(
		new StdioClientTransport({
			command: process.execPath,
			args: [CLI, "mcp"],
			env: { PATH: process.env.PATH ?? "", ISSUES_SESSION_FILE: sessionFile },
		}),
	);
	return toolsOf(client);
}

let h: Harness;
/** One signed-in session file per development user, by user id. */
const sessionFiles = new Map<string, string>();
const fileOf = (user: User) => sessionFiles.get(user.id) ?? "";
const sessionOf = (user: User): Session =>
	JSON.parse(readFileSync(fileOf(user), "utf8"));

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
	h = await startHarness();
	const users = [h.reporter, h.triager, h.productManager, h.assignee];
	for (const [index, user] of users.entries()) {
		sessionFiles.set(user.id, await login(DEV_USERS[index].email));
	}
});
afterAll(() => h?.close());
beforeEach(() => h.reset());

const backlogNumbers = async () =>
	numbers((await h.as(h.productManager).get("/api/issues/backlog")).body);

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
		OPERATIONS.map((operation) => operation.id),
		expected,
	);

	const tools = await assistant(sessionOf(h.reporter));
	assert.deepEqual(await tools.names(), OPERATIONS.map(toolName));
	await tools.close();

	const { out } = await issues(fileOf(h.reporter), ["commands"]);
	assert.deepEqual(
		out.commands.map((each: { command: string }) => each.command),
		OPERATIONS.map(commandName),
	);
	// The liveness probe is marked `x-agent: false`, so it is offered nowhere.
	assert.ok(
		!(await issues(fileOf(h.reporter), ["help"])).stdout.includes("health"),
	);
});

test("[ISSUES-R021] the list of operations is what the contract generates", async () => {
	const fresh = join(scratch(), "operations.gen.ts");
	await new Promise<void>((resolve, reject) =>
		execFile(
			process.execPath,
			[here("../../scripts/generate-operations.ts"), fresh],
			(failure) => (failure ? reject(failure) : resolve()),
		),
	);
	assert.equal(
		readFileSync(here("../../contracts/operations.gen.ts"), "utf8"),
		readFileSync(fresh, "utf8"),
		"run `pnpm generate` and commit the result",
	);
});

test("[ISSUES-R021] a tool and a command return what the API returns", async () => {
	const tools = await assistant(sessionOf(h.reporter));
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

	const triager = await assistant(sessionOf(h.triager));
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

	const assignee = await assistant(sessionOf(h.assignee));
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
	const tools = await assistantOverStdio(fileOf(h.triager));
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
	const tools = await assistantOverStdio(nobody);
	const args: Record<string, unknown> = {
		number: 1,
		title: "Sneaked in",
		effort: "small",
		priority: "urgent",
		status: "done",
		assignee: h.assignee.id,
	};
	for (const operation of OPERATIONS) {
		const wanted = Object.fromEntries(
			Object.keys(operation.input.properties)
				.filter((name) => name in args)
				.map((name) => [name, args[name]]),
		);
		const result = await tools.call(toolName(operation), wanted);
		assert.equal(result.failed, true, operation.id);
		assert.equal(result.data.error.code, "unauthenticated", operation.id);
		assert.match(result.data.error.message, /issues login/);

		const ran = await issues(nobody, [
			commandName(operation),
			...operation.pathArguments.map((name) => String(wanted[name])),
			...operation.bodyArguments
				.filter((name) => name in wanted)
				.flatMap((name) => [`--${name}`, String(wanted[name])]),
		]);
		assert.equal(ran.code, 3, operation.id);
		assert.equal(ran.error.code, "unauthenticated", operation.id);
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

	const tools = await assistant(session);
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
	const tools = await assistant(sessionOf(h.productManager));

	const refusals: [string, Record<string, unknown>, string[], number][] = [
		[
			"set_priority",
			{ number: 1, priority: "soon" },
			["set-priority", "1", "--priority", "soon"],
			422,
		],
		[
			"set_priority",
			{ number: 999, priority: "low" },
			["set-priority", "999", "--priority", "low"],
			404,
		],
		[
			"set_status",
			{ number: 1, status: "in_progress" },
			["set-status", "1", "--status", "in_progress"],
			409,
		],
		["create_issue", { title: "   " }, ["create-issue", "--title", "   "], 422],
	];
	for (const [tool, args, command, status] of refusals) {
		const operation = OPERATIONS.find((each) => toolName(each) === tool);
		assert.ok(operation);
		const direct = await call(sessionOf(h.productManager), operation, args);
		assert.equal(direct.status, status, tool);
		assert.ok(direct.body.error.message.length > 0);

		const result = await tools.call(tool, args);
		assert.equal(result.failed, true, tool);
		assert.deepEqual(result.data, direct.body, tool);

		const ran = await issues(fileOf(h.productManager), command);
		assert.equal(ran.code, 1, tool);
		assert.deepEqual(ran.error, direct.body.error, tool);
	}
	await tools.close();
	assert.deepEqual(await backlogNumbers(), [1]);
});

test("[ISSUES-R023] a missing argument is named before the API is asked", async () => {
	const tools = await assistant(sessionOf(h.reporter));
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
	assert.equal(statSync(file).mode & 0o777, 0o600);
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
	const tools = OPERATIONS.map(toolName);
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
