import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { typeformIsSignatureValid } from "./config";

const secret = "test-secret";
const body = Buffer.from(JSON.stringify({ event_id: "evt_1" }));
const sign = (b: Buffer) => "sha256=" + crypto.createHmac("sha256", secret).update(b).digest("base64");

test("accepts a valid Typeform signature", () => {
  assert.equal(typeformIsSignatureValid({ secret, rawBody: body, signatureHeader: sign(body) }), true);
});

test("rejects a body that was changed after signing", () => {
  const tampered = Buffer.from(JSON.stringify({ event_id: "evt_2" }));
  assert.equal(typeformIsSignatureValid({ secret, rawBody: tampered, signatureHeader: sign(body) }), false);
});

test("rejects a missing or malformed signature header", () => {
  assert.equal(typeformIsSignatureValid({ secret, rawBody: body, signatureHeader: undefined }), false);
  assert.equal(typeformIsSignatureValid({ secret, rawBody: body, signatureHeader: "md5=abc" }), false);
});
