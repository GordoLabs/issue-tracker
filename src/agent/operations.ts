// What the MCP server and the CLI share: the list of operations, the names
// each surface gives them, and how a set of arguments becomes an API request.
import { OPERATIONS, type Operation } from "../../contracts/operations.gen.ts";

export { OPERATIONS, type Operation };

export type Arguments = Record<string, unknown>;

/** A mistake in how a tool or command was called, before the API is asked. */
export class UsageError extends Error {}

const words = (id: string) =>
	id
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(" ");

/** The MCP tool for an operation: `createIssue` is `create_issue`. */
export const toolName = (operation: Operation) => words(operation.id).join("_");

/** The CLI command for an operation: `createIssue` is `create-issue`. */
export const commandName = (operation: Operation) =>
	words(operation.id).join("-");

export interface ApiRequest {
	method: string;
	path: string;
	body?: Arguments;
}

/**
 * The API request for an operation and its arguments. Only what the API
 * cannot be asked without is checked here: a missing argument, or one the
 * operation does not have. Whether a value is allowed is the API's to say,
 * so its messages reach the agent unchanged.
 */
export function toRequest(operation: Operation, args: Arguments): ApiRequest {
	const known = Object.keys(operation.input.properties);
	for (const name of Object.keys(args)) {
		if (!known.includes(name)) {
			throw new UsageError(
				`${operation.id} has no argument "${name}". It takes: ${known.join(", ") || "nothing"}.`,
			);
		}
	}
	for (const name of operation.input.required) {
		if (args[name] === undefined || args[name] === null || args[name] === "") {
			throw new UsageError(`${operation.id} needs "${name}".`);
		}
	}
	let path = operation.path;
	for (const name of operation.pathArguments) {
		path = path.replace(`{${name}}`, encodeURIComponent(String(args[name])));
	}
	if (operation.method === "GET") return { method: "GET", path };
	const body: Arguments = {};
	for (const name of operation.bodyArguments) {
		if (args[name] !== undefined) body[name] = args[name];
	}
	return { method: operation.method, path, body };
}
