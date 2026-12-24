// Vercel entry for mcp.vandam.ai: the compiled hosted app. vercel.json builds everything first
// and rewrites only the MCP paths here; the rest of the domain is the static site.
export { default } from "../hosted/dist/vercel.js";
