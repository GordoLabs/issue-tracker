// The MCP server: one tool per operation of the contract. It holds no
// business logic and no data. Every call goes to the API as the person who
// signed in, so the API and the database decide what is allowed, exactly as
// they do for the screen.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
	CallToolRequestSchema,
	type CallToolResult,
	ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
	type Arguments,
	OPERATIONS,
	type Operation,
	toolName,
	UsageError,
} from "./operations.ts";
import { call, loadSession, type Reply, Unreachable } from "./session.ts";

/** Sent to the agent once, when it connects. */
const INSTRUCTIONS = `The issue tracker of the person you are working for. Every tool acts as that person: an issue you create is reported by them, and you can do only what they can.

An issue has a number (#12), a status (open, in_progress, done), an optional assignee, and three values that are null until someone sets them: impact (the reporter's view of how badly customers are hurt), effort (the triager's estimate) and priority.

Priority is a person's decision. Recommend one if asked, and call set_priority only with a priority the person stated or approved.

To find an issue's number from its title, read list_backlog. To assign, get the user's id from list_users first. If a tool says nobody is signed in, ask the person to run \`issues login\` in a terminal.`;

export type Caller = (operation: Operation, args: Arguments) => Promise<Reply>;

const text = (value: unknown) => ({
	type: "text" as const,
	text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
});

/** The API's refusal, word for word, as a tool error the agent can act on. */
function refusal(reply: Reply): CallToolResult {
	const error = reply.body?.error ?? {
		code: "internal",
		message: `The issue tracker answered ${reply.status}.`,
	};
	return {
		isError: true,
		content: [text(error)],
		structuredContent: { error },
	};
}

/** An MCP server offering every operation, each one made through `caller`. */
export function createMcpServer(caller: Caller): Server {
	const server = new Server(
		{ name: "issue-tracker", version: "0.1.0" },
		{ capabilities: { tools: {} }, instructions: INSTRUCTIONS },
	);

	server.setRequestHandler(ListToolsRequestSchema, async () => ({
		tools: OPERATIONS.map((operation) => {
			const reads = operation.method === "GET";
			return {
				name: toolName(operation),
				title: operation.summary.replace(/\s*\([^)]*\)$/, ""),
				description: operation.description,
				inputSchema: operation.input,
				annotations: {
					readOnlyHint: reads,
					destructiveHint: false,
					// Setting a value to what it already is changes nothing.
					idempotentHint: reads || operation.method === "PUT",
					openWorldHint: false,
				},
			};
		}),
	}));

	server.setRequestHandler(
		CallToolRequestSchema,
		async (request): Promise<CallToolResult> => {
			const operation = OPERATIONS.find(
				(each) => toolName(each) === request.params.name,
			);
			if (!operation) {
				return refusal({
					status: 404,
					body: {
						error: {
							code: "not_found",
							message: `There is no tool "${request.params.name}". The tools are: ${OPERATIONS.map(toolName).join(", ")}.`,
						},
					},
				});
			}
			try {
				const reply = await caller(operation, request.params.arguments ?? {});
				if (reply.status >= 400) return refusal(reply);
				return { content: [text(reply.body)], structuredContent: reply.body };
			} catch (error) {
				if (error instanceof UsageError || error instanceof Unreachable) {
					const code = error instanceof UsageError ? "invalid" : "unavailable";
					return refusal({
						status: 400,
						body: { error: { code, message: error.message } },
					});
				}
				throw error;
			}
		},
	);

	return server;
}

/**
 * Serves MCP over stdin and stdout, which is how a desktop assistant or a
 * coding agent starts a local server. The session is read on every call, so
 * signing in or out in a terminal takes effect without restarting the agent.
 */
export async function serveStdio(): Promise<void> {
	const server = createMcpServer((operation, args) =>
		call(loadSession(), operation, args),
	);
	await server.connect(new StdioServerTransport());
}
