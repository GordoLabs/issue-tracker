import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

test("contracts/openapi.gen.ts is what the contract generates", () => {
	const fresh = join(mkdtempSync(join(tmpdir(), "openapi-")), "openapi.gen.ts");
	execFileSync(
		here("../node_modules/.bin/openapi-typescript"),
		[
			here("../contracts/openapi.yaml"),
			"--enum-values",
			"--root-types",
			"-o",
			fresh,
		],
		{ stdio: "pipe" },
	);
	assert.equal(
		readFileSync(here("../contracts/openapi.gen.ts"), "utf8"),
		readFileSync(fresh, "utf8"),
		"run `pnpm --filter @fias/issue-tracker generate` and commit the result",
	);
});
