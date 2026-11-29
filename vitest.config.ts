import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [react()],
	test: {
		include: ["tests/**/*.test.{ts,tsx}"],
		// One file at a time: the performance budget is measured in-process and
		// must not compete with the other suites for the machine.
		fileParallelism: false,
		testTimeout: 30_000,
		hookTimeout: 30_000,
		reporters: ["default", "junit"],
		outputFile: { junit: "../../.reports/junit/issue-tracker.xml" },
	},
});
