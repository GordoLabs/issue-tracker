import {
	effortValues,
	impactValues,
	priorityValues,
	type SchemaImpact,
	statusValues,
} from "../../contracts/openapi.gen.ts";
import { ApiError, invalid } from "./errors.ts";

// The allowed values come from the contract, through the generated file.
export const STATUSES = statusValues;
export const PRIORITIES = priorityValues;
export const IMPACTS = impactValues;
export const EFFORTS = effortValues;

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 10_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
	typeof value === "string" && UUID.test(value);

/** Length as Postgres counts it: code points, not UTF-16 units. */
const length = (text: string) => [...text].length;

/** Postgres text cannot hold a NUL, so it is rejected here by name. */
function rejectNul(field: string, text: string): void {
	if (text.includes("\u0000")) {
		throw invalid(field, `${field} cannot contain a NUL character`);
	}
}

export type Body = Record<string, unknown>;

export function asObject(value: unknown): Body {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new ApiError(400, "bad_request", "the body must be a JSON object");
	}
	return value as Body;
}

/** A required field holding one of a closed list of values. */
export function oneOf<T extends string>(
	body: Body,
	field: string,
	allowed: readonly T[],
): T {
	const value = body[field];
	if (typeof value === "string" && allowed.includes(value as T)) {
		return value as T;
	}
	throw invalid(field, `${field} must be one of: ${allowed.join(", ")}`);
}

/** A `NewIssue` from the contract, after trimming and with absent fields as null. */
export interface NewIssue {
	title: string;
	description: string | null;
	impact: SchemaImpact | null;
}

export function newIssue(body: Body): NewIssue {
	const title = typeof body.title === "string" ? body.title.trim() : "";
	if (title === "") {
		throw invalid("title", "title is required and cannot be blank");
	}
	rejectNul("title", title);
	if (length(title) > TITLE_MAX) {
		throw invalid("title", `title must be at most ${TITLE_MAX} characters`);
	}

	const description = body.description ?? null;
	if (description !== null && typeof description !== "string") {
		throw invalid("description", "description must be text");
	}
	if (description !== null) rejectNul("description", description);
	if (description !== null && length(description) > DESCRIPTION_MAX) {
		throw invalid(
			"description",
			`description must be at most ${DESCRIPTION_MAX.toLocaleString("en-US")} characters`,
		);
	}

	const impact =
		body.impact === undefined || body.impact === null
			? null
			: oneOf(body, "impact", IMPACTS);

	return { title, description, impact };
}
