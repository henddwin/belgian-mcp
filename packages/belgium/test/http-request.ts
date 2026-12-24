// Minimal in-process HTTP client for the Express app (no supertest dependency).
import type { Express } from "express";
import type { AddressInfo } from "node:net";

export default async function request(app: Express, method: string, path: string, body?: unknown) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const { port } = server.address() as AddressInfo;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: res.status, body: parsed };
  } finally {
    server.close();
  }
}
