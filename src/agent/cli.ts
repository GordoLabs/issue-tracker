#!/usr/bin/env node
// `issues`: the issue tracker from a terminal, for people, scripts and
// agents that run commands. One command per operation of the contract, the
// same list the MCP server offers as tools.
//
//   issues login --url https://issues.example.com --email rosa@example.com
//   issues create-issue --title "Checkout button unresponsive" --impact high
//   issues list-backlog
//   issues set-status 12 --status done
//   issues mcp                       # serve the same operations over MCP
//
// Results are JSON on stdout. A refusal is the API's error as JSON on stderr.
// Exit codes: 0 done, 1 the API refused, 2 the command was wrong,
// 3 nobody is signed in, 4 the issue tracker could not be reached.
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serveStdio } from "./mcp.ts";
import {
	type Arguments,
	commandName,
	OPERATIONS,
	type Operation,
	toolName,
	UsageError,
} from "./operations.ts";
import {
	call,
	currentUser,
	loadSession,
	signIn,
	signOut,
	Unreachable,
} from "./session.ts";

const SKILLS_DIRECTORY = fileURLToPath(
	new URL("../../user-skills", import.meta.url),
);
const DEFAULT_URL = "http://localhost:8080";

const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
function refuse(error: unknown, exitCode: number): never {
	console.error(JSON.stringify({ error }, null, 2));
	process.exit(exitCode);
}

/** How an operation is typed: `set-status <number> --status <open|in_progress|done>`. */
function usage(operation: Operation): string {
	const describe = (name: string) => {
		const schema = operation.input.properties[name] as {
			enum?: string[];
			oneOf?: { enum?: string[] }[];
		};
		const allowed =
			schema.enum ?? schema.oneOf?.flatMap((each) => each.enum ?? []);
		return allowed?.length ? allowed.join("|") : name;
	};
	const required = new Set(operation.input.required);
	return [
		commandName(operation),
		...operation.pathArguments.map((name) => `<${name}>`),
		...operation.bodyArguments.map((name) =>
			required.has(name)
				? `--${name} <${describe(name)}>`
				: `[--${name} <${describe(name)}>]`,
		),
	].join(" ");
}

function help(): string {
	const entry = (usageLine: string, what: string) =>
		`  ${usageLine}\n      ${what}`;
	return [
		"issues: the issue tracker from a terminal. Results are JSON.",
		"",
		entry(
			"login --url <address> --email <email>",
			"Sign in. The password is asked for, never passed as an argument",
		),
		entry("logout", "End the session"),
		entry("whoami", "Who is signed in"),
		"",
		...OPERATIONS.map((each) =>
			entry(usage(each), each.summary.replace(/\s*\([^)]*\)$/, "")),
		),
		"",
		entry("commands", "Every command in full, as JSON"),
		entry("mcp", "Serve the same operations over MCP (stdio)"),
		entry(
			"skills [--install <directory>]",
			"List the skills for assistants, or copy them into a directory",
		),
		entry("help [command]", "This, or one command in full"),
	].join("\n");
}

/** Every command as data, so an agent can learn the CLI without the help text. */
const catalog = () =>
	OPERATIONS.map((operation) => ({
		command: commandName(operation),
		tool: toolName(operation),
		usage: `issues ${usage(operation)}`,
		description: operation.description,
		arguments: operation.input,
	}));

/** Reads a line without showing it, for a password. */
function askHidden(question: string): Promise<string> {
	const muted = new Writable({ write: (_chunk, _encoding, done) => done() });
	const reader = createInterface({
		input: process.stdin,
		output: muted,
		terminal: true,
	});
	process.stderr.write(question);
	return new Promise((resolve) => {
		reader.question("", (answer) => {
			reader.close();
			process.stderr.write("\n");
			resolve(answer);
		});
	});
}

async function login(argv: string[]): Promise<void> {
	const { values } = parseArgs({
		args: argv,
		options: { url: { type: "string" }, email: { type: "string" } },
	});
	const url =
		values.url ?? process.env.ISSUES_URL ?? loadSession()?.url ?? DEFAULT_URL;
	if (!values.email) throw new UsageError("login needs --email <email>.");
	// The password is typed by the person, or handed to a script in the
	// environment. It is never an argument, where other processes can read it.
	let password = process.env.ISSUES_PASSWORD;
	if (!password) {
		if (!process.stdin.isTTY) {
			throw new UsageError(
				"login asks for the password in a terminal. Run it yourself, not through an agent, or set ISSUES_PASSWORD for a script.",
			);
		}
		password = await askHidden(`Password for ${values.email}: `);
	}
	const session = await signIn(url, values.email, password);
	if (!session) {
		refuse(
			{
				code: "unauthenticated",
				message: "The email or the password is wrong.",
			},
			3,
		);
	}
	print({ signed_in: session.user, url: session.url });
}

async function whoami(): Promise<void> {
	const session = loadSession();
	const user = session ? await currentUser(session) : null;
	if (!session || !user) {
		refuse(
			{
				code: "unauthenticated",
				message: "Nobody is signed in. Run `issues login`.",
			},
			3,
		);
	}
	print({ user, url: session.url });
}

interface Skill {
	name: string;
	description: string;
	directory: string;
}

function skills(): Skill[] {
	if (!existsSync(SKILLS_DIRECTORY)) return [];
	return readdirSync(SKILLS_DIRECTORY, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => {
			const directory = join(SKILLS_DIRECTORY, entry.name);
			const source = readFileSync(join(directory, "SKILL.md"), "utf8");
			const field = (name: string) =>
				new RegExp(`^${name}: (.*)$`, "m").exec(source)?.[1] ?? "";
			return {
				name: field("name"),
				description: field("description"),
				directory,
			};
		});
}

function installSkills(argv: string[]): void {
	const { values } = parseArgs({
		args: argv,
		options: { install: { type: "string" } },
	});
	if (!values.install) {
		print({ skills: skills() });
		return;
	}
	const installed = skills().map((skill) => {
		const target = join(values.install as string, skill.name);
		cpSync(skill.directory, target, { recursive: true });
		return target;
	});
	print({ installed });
}

/** Turns `12 --status done` into `{ number: 12, status: "done" }`. */
function argumentsOf(operation: Operation, argv: string[]): Arguments {
	const wrong = new UsageError(`Usage: issues ${usage(operation)}`);
	let parsed: ReturnType<typeof parseArgs>;
	try {
		parsed = parseArgs({
			args: argv,
			options: Object.fromEntries(
				operation.bodyArguments.map((name) => [name, { type: "string" }]),
			),
			allowPositionals: true,
		});
	} catch {
		// A flag the command does not have, or one given no value.
		throw wrong;
	}
	const { values, positionals } = parsed;
	if (positionals.length !== operation.pathArguments.length) throw wrong;
	const args: Arguments = { ...values };
	operation.pathArguments.forEach((name, index) => {
		const type = operation.input.properties[name].type;
		const value = positionals[index];
		args[name] =
			(type === "integer" || type === "number") && value.trim() !== ""
				? Number(value)
				: value;
	});
	return args;
}

async function main(argv: string[]): Promise<void> {
	const [command, ...rest] = argv;
	if (!command || command === "help" || command === "--help") {
		const operation = OPERATIONS.find((each) => commandName(each) === rest[0]);
		console.log(
			operation
				? `issues ${usage(operation)}\n\n${operation.description}`
				: help(),
		);
		return;
	}
	if (command === "login") return login(rest);
	if (command === "logout") {
		await signOut();
		return print({ signed_out: true });
	}
	if (command === "whoami") return whoami();
	if (command === "commands") return print({ commands: catalog() });
	if (command === "skills") return installSkills(rest);
	if (command === "mcp") return serveStdio();

	const operation = OPERATIONS.find((each) => commandName(each) === command);
	if (!operation) {
		throw new UsageError(
			`There is no command "${command}". Run \`issues help\`.`,
		);
	}
	if (rest.includes("--help")) {
		console.log(`issues ${usage(operation)}\n\n${operation.description}`);
		return;
	}
	const reply = await call(
		loadSession(),
		operation,
		argumentsOf(operation, rest),
	);
	if (reply.status === 401) refuse(reply.body?.error, 3);
	if (reply.status >= 400) {
		refuse(
			reply.body?.error ?? {
				code: "internal",
				message: `The issue tracker answered ${reply.status}.`,
			},
			1,
		);
	}
	print(reply.body);
}

try {
	await main(process.argv.slice(2));
} catch (error) {
	if (error instanceof Unreachable) {
		refuse({ code: "unavailable", message: error.message }, 4);
	}
	// A flag the command does not have is parseArgs's error, not ours.
	const usageMistake =
		error instanceof UsageError ||
		(error instanceof TypeError &&
			String((error as { code?: string }).code).startsWith("ERR_PARSE_ARGS"));
	if (usageMistake) {
		refuse({ code: "usage", message: (error as Error).message }, 2);
	}
	throw error;
}
