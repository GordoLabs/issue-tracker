import { readFileSync } from "node:fs";
import { parse } from "yaml";

type Schema = Record<string, unknown>;

const document = parse(
	readFileSync(new URL("../contracts/openapi.yaml", import.meta.url), "utf8"),
) as {
	paths: Record<string, Record<string, { responses: Record<string, Schema> }>>;
};

function resolve(node: Schema): Schema {
	let current = node;
	while (typeof current.$ref === "string") {
		let target: unknown = document;
		for (const key of current.$ref.replace(/^#\//, "").split("/")) {
			target = (target as Schema)[key];
		}
		if (typeof target !== "object" || target === null) {
			throw new Error(`contract: dangling reference ${current.$ref}`);
		}
		current = target as Schema;
	}
	return current;
}

const typeOf = (value: unknown): string => {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	if (Number.isInteger(value)) return "integer";
	return typeof value;
};

const FORMATS: Record<string, RegExp> = {
	uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
	"date-time": /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/,
};

/** Validates the subset of JSON Schema the contract uses. Returns the problems found. */
function problems(value: unknown, node: Schema, at: string): string[] {
	const schema = resolve(node);
	if (Array.isArray(schema.oneOf)) {
		const matches = (schema.oneOf as Schema[]).filter(
			(option) => problems(value, option, at).length === 0,
		);
		return matches.length === 1
			? []
			: [`${at}: matches ${matches.length} of the oneOf options`];
	}
	const found: string[] = [];
	const actual = typeOf(value);
	if (schema.type !== undefined) {
		const allowed = [schema.type].flat() as string[];
		const fits =
			allowed.includes(actual) ||
			(actual === "integer" && allowed.includes("number"));
		if (!fits)
			return [`${at}: expected ${allowed.join(" or ")}, got ${actual}`];
	}
	if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
		found.push(`${at}: ${JSON.stringify(value)} is not one of ${schema.enum}`);
	}
	if (typeof value === "string" && typeof schema.format === "string") {
		if (!FORMATS[schema.format]?.test(value)) {
			found.push(`${at}: ${JSON.stringify(value)} is not a ${schema.format}`);
		}
	}
	if (typeof value === "number" && typeof schema.minimum === "number") {
		if (value < schema.minimum) found.push(`${at}: below ${schema.minimum}`);
	}
	if (actual === "array" && schema.items) {
		(value as unknown[]).forEach((item, index) => {
			found.push(...problems(item, schema.items as Schema, `${at}[${index}]`));
		});
	}
	if (actual === "object") {
		const object = value as Record<string, unknown>;
		const properties = (schema.properties ?? {}) as Record<string, Schema>;
		for (const key of (schema.required ?? []) as string[]) {
			if (!(key in object)) found.push(`${at}: missing ${key}`);
		}
		for (const [key, item] of Object.entries(object)) {
			if (properties[key]) {
				found.push(...problems(item, properties[key], `${at}.${key}`));
			} else if (schema.additionalProperties === false) {
				found.push(`${at}: undeclared property ${key}`);
			}
		}
	}
	return found;
}

/**
 * Throws unless the contract declares this response for this operation and
 * the body matches the declared schema.
 */
export function assertInContract(
	method: string,
	path: string,
	status: number,
	body: unknown,
): void {
	const call = `${method} ${path} -> ${status}`;
	const template = Object.keys(document.paths).find((candidate) =>
		new RegExp(`^${candidate.replace(/\{\w+\}/g, "[^/]+")}$`).test(path),
	);
	const operation = template
		? document.paths[template][method.toLowerCase()]
		: undefined;
	if (!operation) throw new Error(`contract: no operation for ${call}`);
	const declared = operation.responses[String(status)];
	if (!declared) throw new Error(`contract: undeclared response ${call}`);
	const content = resolve(declared).content as
		| Record<string, { schema: Schema }>
		| undefined;
	const schema = content?.["application/json"]?.schema;
	if (!schema) throw new Error(`contract: no JSON schema for ${call}`);
	const found = problems(body, schema, "body");
	if (found.length > 0) {
		throw new Error(`contract: ${call} does not match:\n${found.join("\n")}`);
	}
}
