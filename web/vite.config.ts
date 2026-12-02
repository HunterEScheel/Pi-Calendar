import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const shared = fileURLToPath(new URL("../api/supabase/functions/_shared", import.meta.url));
// The Pi app + setup scripts are bundled into the SD-card installer page.
const piApp = fileURLToPath(new URL("../pi", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Dependency-free modules shared with the Supabase edge functions.
      "@shared": shared,
    },
  },
  server: { fs: { allow: [".", shared, piApp] } },
});
