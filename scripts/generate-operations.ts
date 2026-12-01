// Writes contracts/operations.gen.ts: every operation of the HTTP contract
// that agents may use, with its arguments as JSON Schema. The MCP server and
// the `issues` CLI are both built from that one list, so neither can offer
// something the API does not, or miss something it does.
//
//   node scripts/generate-operations.ts          # write the file
//   node scripts/generate-operations.ts <path>   # write it somewhere else
//
// An operation is left out only when the contract marks it `x-agent: false`.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

type Json = Record<string, unknown>;

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const contract = parse(
	readFileSync(here("../contracts/openapi.yaml"), "utf8"),
) as Json;

const fail = (message: string): never => {
	console.error(`contracts/openapi.yaml: ${message}`);
	process.exit(1);
};

/** Follows `#/components/...` references, however deep they go. */
function resolve(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(resolve);
	if (value === null || typeof value !== "object") return value;
	const node = value as Json;
	if (typeof node.$ref === "string") {
		let target: unknown = contract;
		for (const part of node.$ref.replace(/^#\//, "").split("/")) {
			target = (target as Json | undefined)?.[part];
		}
		if (target === undefined) fail(`${node.$ref} does not exist`);
		return resolve(target);
	}
	return Object.fromEntries(
		Object.entries(node).map(([key, child]) => [key, resolve(child)]),
	);
}

const METHODS = ["get", "post", "put", "patch", "delete"];
const operations: Json[] = [];

for (const [path, item] of Object.entries(contract.paths as Json)) {
	for (const method of METHODS) {
		const operation = (item as Json)[method] as Json | undefined;
		if (!operation || operation["x-agent"] === false) continue;
		const id = operation.operationId;
		const where = `${method.toUpperCase()} ${path}`;
		if (typeof id !== "string") fail(`${where} has no operationId`);
		if (typeof operation.description !== "string") {
			fail(
				`${where} (${id}) has no description. An agent reads it to decide when to call the operation.`,
			);
		}

		const properties: Json = {};
		const required: string[] = [];
		const pathArguments: string[] = [];
		for (const raw of (operation.parameters as unknown[] | undefined) ?? []) {
			const parameter = resolve(raw) as Json;
			if (parameter.in !== "path") {
				fail(`${id}: only path parameters are supported, not ${parameter.in}`);
			}
			const name = String(parameter.name);
			properties[name] = {
				...(parameter.schema as Json),
				...(parameter.description
					? { description: parameter.description }
					: {}),
			};
			required.push(name);
			pathArguments.push(name);
		}

		const body = resolve(
			(
				(operation.requestBody as Json | undefined)?.content as Json | undefined
			)?.["application/json"],
		) as Json | undefined;
		const schema = body?.schema as Json | undefined;
		const bodyArguments: string[] = [];
		if (schema) {
			if (schema.type !== "object") fail(`${id}: the body must be an object`);
			for (const [name, property] of Object.entries(
				(schema.properties as Json | undefined) ?? {},
			)) {
				if (name in properties) {
					fail(`${id}: "${name}" is both a path parameter and a body field`);
				}
				properties[name] = property;
				bodyArguments.push(name);
			}
			required.push(...((schema.required as string[] | undefined) ?? []));
		}

		operations.push({
			id,
			method: method.toUpperCase(),
			path,
			summary: operation.summary ?? "",
			description: String(operation.description).trim(),
			pathArguments,
			bodyArguments,
			input: {
				type: "object",
				properties,
				required,
				additionalProperties: false,
			},
		});
	}
}

const output = `// Generated from contracts/openapi.yaml by scripts/generate-operations.ts.
// Never edited by hand: change the contract and run \`pnpm generate\`.

/** One operation of the HTTP contract, as agents see it. */
export interface Operation {
	/** The contract's operationId, such as \`createIssue\`. */
	id: string;
	method: string;
	/** The path as the contract writes it, such as \`/api/issues/{number}/status\`. */
	path: string;
	summary: string;
	/** Written for an agent: when to call it and what comes back. */
	description: string;
	/** Arguments that fill the path, in order. */
	pathArguments: string[];
	/** Arguments sent as the JSON body. */
	bodyArguments: string[];
	/** Every argument, as JSON Schema. */
	input: {
		type: "object";
		properties: Record<string, Record<string, unknown>>;
		required: string[];
		additionalProperties: false;
	};
}

export const OPERATIONS: Operation[] = ${JSON.stringify(operations, null, "\t")};
`;

writeFileSync(
	process.argv[2] ?? here("../contracts/operations.gen.ts"),
	output,
);
