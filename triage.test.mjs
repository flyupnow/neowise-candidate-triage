import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./server.mjs";

const manualReview = { status: "manual_review", topic: null, draft: null };

describe("POST /api/triage", () => {
  let server;
  let base;

  before(async () => {
    server = createApp();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  async function triage(body, { raw = false } = {}) {
    const response = await fetch(`${base}/api/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: raw ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  test("при сбое модели предлагает ручной разбор и не возвращает черновик", async () => {
    const started = Date.now();
    const timeout = await triage({ text: "Где заказ [timeout]" });
    const elapsed = Date.now() - started;
    assert.equal(timeout.status, 200);
    assert.deepEqual(timeout.body, manualReview);
    assert.ok(elapsed < 1000, `ожидание модели заняло ${elapsed} мс вместо предела 300 мс`);

    for (const text of [
      "Заявка [error]",
      "Заявка [bad-json]",
      "Заявка [bad-topic]",
      "Заявка [empty-draft]",
    ]) {
      const result = await triage({ text });
      assert.equal(result.status, 200, text);
      assert.deepEqual(result.body, manualReview, text);
    }
  });

  test("пустой и некорректный ввод отклоняется", async () => {
    for (const body of [{ text: "" }, { text: "   " }, {}, { text: null }, { text: 5 }, { text: true }]) {
      const result = await triage(body);
      assert.equal(result.status, 400, JSON.stringify(body));
      assert.deepEqual(result.body, { status: "invalid_input" });
    }

    const broken = await triage("{", { raw: true });
    assert.equal(broken.status, 400);
    assert.deepEqual(broken.body, { status: "invalid_input" });
  });

  test("обычная заявка получает тему и непустой черновик", async () => {
    const cases = [
      ["Когда будет доставка заказа?", "delivery"],
      ["Подскажите цену доставки", "pricing"],
      ["Нужна консультация по заявке", "other"],
    ];
    for (const [text, topic] of cases) {
      const result = await triage({ text });
      assert.equal(result.status, 200, text);
      assert.equal(result.body.status, "ready", text);
      assert.equal(result.body.topic, topic, text);
      assert.equal(typeof result.body.draft, "string", text);
      assert.ok(result.body.draft.trim().length > 0, text);
    }
  });
});
