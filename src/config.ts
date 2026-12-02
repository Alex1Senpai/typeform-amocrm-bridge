import crypto from "node:crypto";
import fs from "node:fs";
import { parseFieldMap, type FieldMap } from "./mapping";

export type AppConfig = {
  port: number;
  databaseUrl: string;
  typeform: {
    webhookSecret?: string;
  };
  amocrm: {
    baseUrl: string;
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    accessToken?: string;
    refreshToken?: string;
    pipelineId: number;
    initialStatusId?: number;
  };
  fieldMap: FieldMap;
};

function readEnv(name: string): string | undefined {
  const v = process.env[name];
  if (v === undefined || v.trim().length === 0) return undefined;
  return v;
}

function mustReadEnv(name: string): string {
  const v = readEnv(name);
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

function toInt(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) throw new Error(`Invalid integer env var ${name}=${value}`);
  return n;
}

function mustReadInt(name: string): number {
  const n = toInt(name, mustReadEnv(name));
  if (n === undefined) throw new Error(`Missing env var: ${name}`);
  return n;
}

function normalizeBaseUrl(name: string, raw: string): string {
  const trimmed = raw.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    return `${u.protocol}//${u.host}`;
  } catch {
    throw new Error(`Invalid URL in env var ${name}`);
  }
}

function loadFieldMap(path: string | undefined): FieldMap {
  if (!path) return { hidden: {}, answers: [] };
  return parseFieldMap(fs.readFileSync(path, "utf8"));
}

export function getConfig(): AppConfig {
  return {
    port: toInt("PORT", readEnv("PORT")) ?? 3000,
    databaseUrl: mustReadEnv("DATABASE_URL"),
    typeform: {
      webhookSecret: readEnv("TYPEFORM_WEBHOOK_SECRET")
    },
    amocrm: {
      baseUrl: normalizeBaseUrl("AMOCRM_BASE_URL", mustReadEnv("AMOCRM_BASE_URL")),
      clientId: readEnv("AMOCRM_CLIENT_ID"),
      clientSecret: readEnv("AMOCRM_CLIENT_SECRET"),
      redirectUri: readEnv("AMOCRM_REDIRECT_URI"),
      accessToken: readEnv("AMOCRM_ACCESS_TOKEN"),
      refreshToken: readEnv("AMOCRM_REFRESH_TOKEN"),
      pipelineId: mustReadInt("AMOCRM_PIPELINE_ID"),
      initialStatusId: toInt("AMOCRM_INITIAL_STATUS_ID", readEnv("AMOCRM_INITIAL_STATUS_ID"))
    },
    fieldMap: loadFieldMap(readEnv("FIELD_MAP_PATH"))
  };
}

/** Typeform signs the raw body: "sha256=" + base64(HMAC-SHA256(secret, body)). */
export function typeformIsSignatureValid(params: {
  secret: string;
  rawBody: Buffer;
  signatureHeader: string | undefined;
}): boolean {
  const { secret, rawBody, signatureHeader } = params;
  if (!signatureHeader) return false;
  const prefix = "sha256=";
  if (!signatureHeader.startsWith(prefix)) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("base64");
  const got = signatureHeader.slice(prefix.length);
  const expectedBuf = Buffer.from(expected);
  const gotBuf = Buffer.from(got);
  if (expectedBuf.length !== gotBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, gotBuf);
}
