// The Drizzle view of the tables in ../../migrations/, and of auth.users,
// which core/auth owns.
// The SQL migrations are the source of truth and dbmate applies them; this
// file only describes them to the query builder, so change both together.
import { integer, pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";
import {
	effortValues,
	impactValues,
	priorityValues,
	statusValues,
} from "../../contracts/openapi.gen.ts";

const schema = pgSchema("issue_tracker");

type Values<T extends string> = [T, ...T[]];
const status = schema.enum(
	"issue_status",
	statusValues as Values<(typeof statusValues)[number]>,
);
const priority = schema.enum(
	"issue_priority",
	priorityValues as Values<(typeof priorityValues)[number]>,
);
const impact = schema.enum(
	"issue_impact",
	impactValues as Values<(typeof impactValues)[number]>,
);
const effort = schema.enum(
	"issue_effort",
	effortValues as Values<(typeof effortValues)[number]>,
);

/** The columns of core/auth's users that the API's role may read. */
export const users = pgSchema("auth").table("users", {
	id: uuid("id").primaryKey(),
	name: text("name").notNull(),
});

export const issues = schema.table("issues", {
	number: integer("number").primaryKey(),
	title: text("title").notNull(),
	description: text("description"),
	reporterId: uuid("reporter_id").notNull(),
	assigneeId: uuid("assignee_id"),
	status: status("status").notNull(),
	priority: priority("priority"),
	impact: impact("impact"),
	effort: effort("effort"),
	createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

/**
 * The same table as the API's role may insert into it: three columns. The
 * database sets the rest, and the role has no INSERT privilege on them, so an
 * insert must not name them. Drizzle names every column of the table it is
 * given, hence this narrower description.
 */
export const newIssues = schema.table("issues", {
	title: text("title").notNull(),
	description: text("description"),
	impact: impact("impact"),
});
