import type { SchemaError } from "../../contracts/openapi.gen.ts";

export type ErrorCode = SchemaError["error"]["code"];
type Status = 400 | 401 | 403 | 404 | 409 | 422 | 500 | 503;

/** An error the API reports to the caller, as the contract's `Error` schema. */
export class ApiError extends Error {
	readonly status: Status;
	readonly code: ErrorCode;
	readonly field: string | undefined;

	constructor(
		status: Status,
		code: ErrorCode,
		message: string,
		field?: string,
	) {
		super(message);
		this.status = status;
		this.code = code;
		this.field = field;
	}

	body(): SchemaError {
		return {
			error: {
				code: this.code,
				message: this.message,
				...(this.field === undefined ? {} : { field: this.field }),
			},
		};
	}
}

export const invalid = (field: string, message: string) =>
	new ApiError(422, "invalid", message, field);

export const notFound = (message: string) =>
	new ApiError(404, "not_found", message);

export const noUser = () =>
	new ApiError(401, "unauthenticated", "sign in first");

export const crossSite = () =>
	new ApiError(403, "forbidden", "this request came from another site");
