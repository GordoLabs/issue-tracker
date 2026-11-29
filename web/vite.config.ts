import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [react()],
	build: { outDir: "dist", emptyOutDir: true },
	// `pnpm dev:web` serves the screen and sends API calls to a running API.
	server: { proxy: { "/api": process.env.API_URL ?? "http://localhost:8080" } },
});
