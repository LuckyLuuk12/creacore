// Tauri has no Node server: the app is a client-rendered SPA. adapter-static
// emits a single fallback `index.html` that Tauri loads (see vite.config.ts).
export const prerender = false;
export const ssr = false;
