// Vite config for the Seance web app: React and Tailwind plugins, dev server on loopback port 5173 (no `host` option, on purpose).
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true },
});
