export type ErrorCode =
	| "bad_request"
	| "unauthenticated"
	| "not_found"
	| "invalid"
	| "unassigned"
	| "unavailable"
	| "internal";

/** An error the API reports to the caller, as the contract's `Error` schema. */
export class ApiError extends Error {
	readonly status: number;
	readonly code: ErrorCode;
	readonly field: string | undefined;

	constructor(
		status: number,
		code: ErrorCode,
		message: string,
		field?: string,
	) {
		super(message);
		this.status = status;
		this.code = code;
		this.field = field;
	}

	body(): { error: { code: ErrorCode; message: string; field?: string } } {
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
