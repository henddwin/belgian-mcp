// Vercel entry: serves the compiled Express app from src/http.ts as one function.
// vercel.json runs `npm run build` first and rewrites every path here.
export { default } from "../dist/http.js";
