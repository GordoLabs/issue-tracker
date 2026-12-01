// Generated from contracts/openapi.yaml by scripts/generate-operations.ts.
// Never edited by hand: change the contract and run `pnpm generate`.

/** One operation of the HTTP contract, as agents see it. */
export interface Operation {
	/** The contract's operationId, such as `createIssue`. */
	id: string;
	method: string;
	/** The path as the contract writes it, such as `/api/issues/{number}/status`. */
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

export const OPERATIONS: Operation[] = [
	{
		"id": "listUsers",
		"method": "GET",
		"path": "/api/users",
		"summary": "The users an issue can be assigned to",
		"description": "Lists every user with their id and name. Use it to find the id of the person an issue should be assigned to before calling assignIssue; never guess an id.",
		"pathArguments": [],
		"bodyArguments": [],
		"input": {
			"type": "object",
			"properties": {},
			"required": [],
			"additionalProperties": false
		}
	},
	{
		"id": "createIssue",
		"method": "POST",
		"path": "/api/issues",
		"summary": "Create an issue (ISSUES-R001, R002, R003)",
		"description": "Records a new issue, reported by the signed-in user, and returns it with its number, which the reporter quotes back to the customer. Give a short title that names the problem. State impact (how badly customers are hurt) only when the person said it or it is plain from what they said. A new issue has status open and no assignee, priority or effort.",
		"pathArguments": [],
		"bodyArguments": [
			"title",
			"description",
			"impact"
		],
		"input": {
			"type": "object",
			"properties": {
				"title": {
					"type": "string",
					"description": "1 to 200 characters after trimming whitespace."
				},
				"description": {
					"description": "Optional detail in plain text, up to 10,000 characters.",
					"type": [
						"string",
						"null"
					],
					"maxLength": 10000
				},
				"impact": {
					"description": "How badly customers are hurt. Can only be set now.",
					"oneOf": [
						{
							"type": "string",
							"enum": [
								"high",
								"medium",
								"low"
							]
						},
						{
							"type": "null"
						}
					]
				}
			},
			"required": [
				"title"
			],
			"additionalProperties": false
		}
	},
	{
		"id": "listBacklog",
		"method": "GET",
		"path": "/api/issues/backlog",
		"summary": "Every unfinished issue, undecided first (ISSUES-R015, R016, R017)",
		"description": "Returns every issue that is not done, whoever reported it or owns it: issues with no priority first, oldest first, then the rest in priority order. Use it to triage, to prioritize, or to find an issue number from its title. Finished issues are not in it. A null priority, impact, effort or assignee means it has not been set.",
		"pathArguments": [],
		"bodyArguments": [],
		"input": {
			"type": "object",
			"properties": {},
			"required": [],
			"additionalProperties": false
		}
	},
	{
		"id": "listAssignedToMe",
		"method": "GET",
		"path": "/api/issues/assigned-to-me",
		"summary": "My unfinished issues in priority order (ISSUES-R012, R013, R017)",
		"description": "Returns the unfinished issues assigned to the signed-in user, in priority order, so the first one is what to work on next. Issues with no priority come last.",
		"pathArguments": [],
		"bodyArguments": [],
		"input": {
			"type": "object",
			"properties": {},
			"required": [],
			"additionalProperties": false
		}
	},
	{
		"id": "listReportedByMe",
		"method": "GET",
		"path": "/api/issues/reported-by-me",
		"summary": "Issues I reported, newest first (ISSUES-R014, R017)",
		"description": "Returns every issue the signed-in user reported, newest first, including finished ones. Use it to tell a customer where their problem stands.",
		"pathArguments": [],
		"bodyArguments": [],
		"input": {
			"type": "object",
			"properties": {},
			"required": [],
			"additionalProperties": false
		}
	},
	{
		"id": "setEffort",
		"method": "PUT",
		"path": "/api/issues/{number}/effort",
		"summary": "Estimate effort (ISSUES-R004)",
		"description": "Records how much work an issue is: small, medium or large. Setting it again replaces it. It changes nothing else, and it never changes the priority.",
		"pathArguments": [
			"number"
		],
		"bodyArguments": [
			"effort"
		],
		"input": {
			"type": "object",
			"properties": {
				"number": {
					"type": "integer",
					"minimum": 1,
					"description": "The issue's number, as in \"#12\", without the \"#\"."
				},
				"effort": {
					"type": "string",
					"enum": [
						"small",
						"medium",
						"large"
					]
				}
			},
			"required": [
				"number",
				"effort"
			],
			"additionalProperties": false
		}
	},
	{
		"id": "setPriority",
		"method": "PUT",
		"path": "/api/issues/{number}/priority",
		"summary": "Set priority (ISSUES-R005)",
		"description": "Sets the order the team works in: urgent, high, medium or low. A priority is a decision a person makes, usually the product manager. Call this only with a priority the person stated or approved; you may recommend one from the impact and effort, and must not choose one for them. Setting it again replaces it.",
		"pathArguments": [
			"number"
		],
		"bodyArguments": [
			"priority"
		],
		"input": {
			"type": "object",
			"properties": {
				"number": {
					"type": "integer",
					"minimum": 1,
					"description": "The issue's number, as in \"#12\", without the \"#\"."
				},
				"priority": {
					"type": "string",
					"enum": [
						"urgent",
						"high",
						"medium",
						"low"
					]
				}
			},
			"required": [
				"number",
				"priority"
			],
			"additionalProperties": false
		}
	},
	{
		"id": "assignIssue",
		"method": "PUT",
		"path": "/api/issues/{number}/assignee",
		"summary": "Assign to a user (ISSUES-R008, R009)",
		"description": "Gives an issue one owner, replacing any current one. The assignee is a user id from listUsers. An issue cannot be unassigned.",
		"pathArguments": [
			"number"
		],
		"bodyArguments": [
			"assignee"
		],
		"input": {
			"type": "object",
			"properties": {
				"number": {
					"type": "integer",
					"minimum": 1,
					"description": "The issue's number, as in \"#12\", without the \"#\"."
				},
				"assignee": {
					"type": "string",
					"format": "uuid",
					"description": "The id of an existing user."
				}
			},
			"required": [
				"number",
				"assignee"
			],
			"additionalProperties": false
		}
	},
	{
		"id": "setStatus",
		"method": "PUT",
		"path": "/api/issues/{number}/status",
		"summary": "Change status (ISSUES-R010, R011)",
		"description": "Moves an issue to open, in_progress or done, from any status to any other. An issue with no assignee cannot move to in_progress: assign it first. A done issue leaves the backlog and its assignee's list.",
		"pathArguments": [
			"number"
		],
		"bodyArguments": [
			"status"
		],
		"input": {
			"type": "object",
			"properties": {
				"number": {
					"type": "integer",
					"minimum": 1,
					"description": "The issue's number, as in \"#12\", without the \"#\"."
				},
				"status": {
					"type": "string",
					"enum": [
						"open",
						"in_progress",
						"done"
					]
				}
			},
			"required": [
				"number",
				"status"
			],
			"additionalProperties": false
		}
	}
];
