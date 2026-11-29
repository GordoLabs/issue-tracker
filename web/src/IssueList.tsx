import type { ReactNode } from "react";
import {
	effortValues,
	priorityValues,
	statusValues,
} from "../../contracts/openapi.gen.ts";
import type { Field, Issue, IssueList as List, User, View } from "./api.ts";

export const NOT_SET = "Not set";
export const UNASSIGNED = "Unassigned";

export type OnChange = (number: number, field: Field, value: string) => void;

/** `in_progress` reads as "In progress". */
export const label = (value: string) =>
	(value.charAt(0).toUpperCase() + value.slice(1)).replaceAll("_", " ");

/** A recorded value, or an explicit "Not set". */
const valueOrNotSet = (value: string | null) =>
	value === null ? <span className="not-set">{NOT_SET}</span> : label(value);

const created = (iso: string) => (
	<time dateTime={iso}>{iso.slice(0, 16).replace("T", " ")}</time>
);

interface Option {
	value: string;
	text: string;
}

const enumOptions = (values: readonly string[]): Option[] =>
	values.map((value) => ({ value, text: label(value) }));

/**
 * A select that saves one field of one issue when changed. With no current
 * value it shows `placeholder`, which cannot be chosen again: values are
 * changed, never cleared.
 */
function FieldSelect(props: {
	issue: Issue;
	field: Field;
	options: Option[];
	current: string | null;
	placeholder: string;
	onChange: OnChange;
}) {
	const { issue, field, options, current, placeholder, onChange } = props;
	return (
		<select
			data-field={field}
			aria-label={`${label(field)} of #${issue.number}`}
			value={current ?? ""}
			onChange={(event) => onChange(issue.number, field, event.target.value)}
		>
			{current === null && (
				<option value="" disabled>
					{placeholder}
				</option>
			)}
			{options.map(({ value, text }) => (
				<option key={value} value={value}>
					{text}
				</option>
			))}
		</select>
	);
}

interface Column {
	heading: string;
	cell: (issue: Issue, users: User[], onChange: OnChange) => ReactNode;
}

const number: Column = { heading: "#", cell: (issue) => `#${issue.number}` };
const title: Column = { heading: "Title", cell: (issue) => issue.title };
const reporter: Column = {
	heading: "Reporter",
	cell: (issue) => issue.reporter.name,
};
const createdAt: Column = {
	heading: "Created",
	cell: (issue) => created(issue.created_at),
};
const statusSelect: Column = {
	heading: "Status",
	cell: (issue, _users, onChange) => (
		<FieldSelect
			issue={issue}
			field="status"
			options={enumOptions(statusValues)}
			current={issue.status}
			placeholder=""
			onChange={onChange}
		/>
	),
};
const priorityText: Column = {
	heading: "Priority",
	cell: (issue) => valueOrNotSet(issue.priority),
};

/**
 * The columns of each list. Priority can be set only in the backlog, so that
 * is where impact and effort sit beside it.
 */
const COLUMNS: Record<View, Column[]> = {
	backlog: [
		number,
		title,
		statusSelect,
		{ heading: "Impact", cell: (issue) => valueOrNotSet(issue.impact) },
		{
			heading: "Effort",
			cell: (issue, _users, onChange) => (
				<FieldSelect
					issue={issue}
					field="effort"
					options={enumOptions(effortValues)}
					current={issue.effort}
					placeholder={NOT_SET}
					onChange={onChange}
				/>
			),
		},
		{
			heading: "Priority",
			cell: (issue, _users, onChange) => (
				<FieldSelect
					issue={issue}
					field="priority"
					options={enumOptions(priorityValues)}
					current={issue.priority}
					placeholder={NOT_SET}
					onChange={onChange}
				/>
			),
		},
		reporter,
		{
			heading: "Assignee",
			cell: (issue, users, onChange) => (
				<FieldSelect
					issue={issue}
					field="assignee"
					options={users.map((user) => ({ value: user.id, text: user.name }))}
					current={issue.assignee?.id ?? null}
					placeholder={UNASSIGNED}
					onChange={onChange}
				/>
			),
		},
	],
	assigned: [number, title, statusSelect, priorityText, reporter, createdAt],
	reported: [
		number,
		title,
		{ heading: "Status", cell: (issue) => label(issue.status) },
		priorityText,
		{
			heading: "Assignee",
			cell: (issue) =>
				issue.assignee === null ? (
					<span className="not-set">{UNASSIGNED}</span>
				) : (
					issue.assignee.name
				),
		},
		createdAt,
	],
};

/** One list as a table, or its empty state. */
export function IssueList(props: {
	view: View;
	list: List;
	users: User[];
	onChange: OnChange;
}) {
	const { view, list, users, onChange } = props;
	if (list.issues.length === 0) {
		return <p className="empty">{list.empty_message}</p>;
	}
	const columns = COLUMNS[view];
	return (
		<table>
			<thead>
				<tr>
					{columns.map((column) => (
						<th key={column.heading} scope="col">
							{column.heading}
						</th>
					))}
				</tr>
			</thead>
			<tbody>
				{list.issues.map((issue) => (
					<tr key={issue.number} data-issue={issue.number}>
						{columns.map((column) => (
							<td key={column.heading} data-column={column.heading}>
								{column.cell(issue, users, onChange)}
							</td>
						))}
					</tr>
				))}
			</tbody>
		</table>
	);
}
