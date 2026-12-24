// Local run of the hosted app: PORT=3000 node dist/server.js
import { createApp } from "./app.js";

const port = Number(process.env.PORT || 3000);
createApp().listen(port, () => console.error(`[mcp.vandam.ai] listening on :${port}`));
