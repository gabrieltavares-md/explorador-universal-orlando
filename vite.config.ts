import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Em dev: Vite na 5173 e proxy de /api para o Express (3001).
// Em producao: o Express serve o build (dist) e a API juntos.
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: { "/api": "http://localhost:3001" },
  },
  build: { outDir: "dist" },
});
