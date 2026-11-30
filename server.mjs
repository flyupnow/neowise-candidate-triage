import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const modelTimeoutMs = 300;
const topics = new Set(["delivery", "pricing", "other"]);

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function manualReview() {
  return { status: "manual_review", topic: null, draft: null };
}

async function triageText(text) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), modelTimeoutMs);
  try {
    const raw = await classify(text, { signal: controller.signal });
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return manualReview();
    }
    const topic = parsed?.topic;
    const draft = parsed?.draft;
    if (!topics.has(topic) || typeof draft !== "string" || draft.trim() === "") {
      return manualReview();
    }
    return { status: "ready", topic, draft };
  } catch {
    return manualReview();
  } finally {
    clearTimeout(timer);
  }
}

async function handleTriage(request, response) {
  let raw;
  try {
    raw = await readBody(request);
  } catch {
    return json(response, 500, { status: "server_error" });
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }

  const text = payload && typeof payload === "object" && !Array.isArray(payload) ? payload.text : undefined;
  if (typeof text !== "string" || text.trim() === "") {
    return json(response, 400, { status: "invalid_input" });
  }

  return json(response, 200, await triageText(text));
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch {
      if (!response.headersSent) json(response, 500, { status: "server_error" });
    }
  });
}

const entry = process.argv[1];
const isDirectRun = Boolean(entry) && import.meta.url === pathToFileURL(path.resolve(entry)).href;

if (isDirectRun) {
  createApp().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
