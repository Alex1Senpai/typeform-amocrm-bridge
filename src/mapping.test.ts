import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLeadCustomFields, matchEnum, parseFieldMap, toAmoDateTime } from "./mapping";
import type { TypeformWebhookPayload } from "./typeform";

const map = parseFieldMap(
  JSON.stringify({
    hidden: { utm_source: 100001 },
    answers: [
      { ref: "full_name", fieldId: 100101, type: "text" },
      { ref: "preferred_date", fieldId: 100103, type: "date" },
      { ref: "plan", fieldId: 100104, type: "enum", enum: { business: 200002, "not sure": 200004 } }
    ]
  })
);

function samplePayload(): TypeformWebhookPayload {
  return {
    event_id: "evt_1",
    event_type: "form_response",
    form_response: {
      form_id: "form_1",
      token: "tok_1",
      hidden: { utm_source: "telegram", unknown_param: "x" },
      answers: [
        { type: "text", field: { id: "f1", ref: "full_name" }, text: "  Jane Doe " },
        { type: "date", field: { id: "f2", ref: "preferred_date" }, date: "2026-03-01" },
        { type: "choice", field: { id: "f3", ref: "plan" }, choice: { label: "Business (10+ seats)" } },
        { type: "text", field: { id: "f4", ref: "unmapped" }, text: "ignored" }
      ]
    }
  };
}

test("maps hidden fields and answers to amoCRM lead fields", () => {
  const fields = buildLeadCustomFields(samplePayload(), map);
  const byId = new Map(fields.map((f) => [f.field_id, f.values[0]]));
  assert.equal(fields.length, 4);
  assert.deepEqual(byId.get(100001), { value: "telegram" });
  assert.deepEqual(byId.get(100101), { value: "Jane Doe" });
  assert.deepEqual(byId.get(100103), { value: "2026-03-01T00:00:00+00:00" });
  assert.deepEqual(byId.get(100104), { enum_id: 200002 });
});

test("an empty field map produces no custom fields", () => {
  assert.deepEqual(buildLeadCustomFields(samplePayload(), { hidden: {}, answers: [] }), []);
});

test("matches enum labels by prefix first, then by substring", () => {
  assert.equal(matchEnum("Business (10+ seats)", { business: 1 }), 1);
  assert.equal(matchEnum("I'm not sure yet", { "not sure": 2 }), 2);
  assert.equal(matchEnum("Something else", { business: 1 }), undefined);
});

test("rejects a field map with a non-integer field id", () => {
  assert.throws(() => parseFieldMap(JSON.stringify({ hidden: { utm_source: "abc" } })), /integer/);
});

test("leaves full datetimes untouched", () => {
  assert.equal(toAmoDateTime("2026-03-01T10:00:00Z"), "2026-03-01T10:00:00Z");
});
