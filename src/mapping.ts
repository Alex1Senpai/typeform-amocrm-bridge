import type { TypeformWebhookPayload } from "./typeform";

export type LeadCustomFieldValue = {
  field_id: number;
  values: Array<{ value?: string; enum_id?: number }>;
};

export type AnswerRule =
  | { ref: string; fieldId: number; type: "text" | "date" }
  | { ref: string; fieldId: number; type: "enum"; enum: Record<string, number> };

/**
 * Account-specific mapping from a Typeform form to amoCRM lead fields.
 * Lives in a JSON file (FIELD_MAP_PATH), so the code stays free of client ids.
 */
export type FieldMap = {
  /** Typeform hidden field name -> amoCRM lead field id (UTM tags, click ids, etc.) */
  hidden: Record<string, number>;
  /** Typeform question ref (or id) -> amoCRM lead field */
  answers: AnswerRule[];
};

type Answer = NonNullable<TypeformWebhookPayload["form_response"]["answers"]>[number];

const RULE_TYPES = new Set(["text", "date", "enum"]);

export function parseFieldMap(raw: string): FieldMap {
  const parsed = JSON.parse(raw) as Partial<FieldMap>;
  const hidden = parsed.hidden ?? {};
  const answers = parsed.answers ?? [];

  for (const [name, fieldId] of Object.entries(hidden)) {
    if (!Number.isInteger(fieldId)) throw new Error(`Field map: hidden.${name} must be an integer field id`);
  }
  for (const rule of answers) {
    if (!rule.ref || !Number.isInteger(rule.fieldId)) {
      throw new Error('Field map: every answer rule needs a "ref" and an integer "fieldId"');
    }
    if (!RULE_TYPES.has(rule.type)) throw new Error(`Field map: unknown type "${String(rule.type)}" for ref ${rule.ref}`);
    if (rule.type === "enum" && (typeof rule.enum !== "object" || rule.enum === null)) {
      throw new Error(`Field map: enum rule for ref ${rule.ref} needs an "enum" object`);
    }
  }
  return { hidden, answers };
}

/** amoCRM expects a full datetime; Typeform sends dates as YYYY-MM-DD. */
export function toAmoDateTime(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const s = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return `${s}T00:00:00+00:00`;
}

export function answerToString(a: Answer): string | undefined {
  if (a.text) return a.text;
  if (a.email) return a.email;
  if (a.phone_number) return a.phone_number;
  if (typeof a.boolean === "boolean") return a.boolean ? "true" : "false";
  if (typeof a.number === "number") return String(a.number);
  if (a.date) return toAmoDateTime(a.date);
  if (a.choice?.label) return a.choice.label;
  if (a.choices?.labels?.length) return a.choices.labels.join(", ");
  return undefined;
}

/** Match a choice label to an enum id: prefix match first, then substring. Case-insensitive. */
export function matchEnum(label: string | undefined, options: Record<string, number>): number | undefined {
  if (!label) return undefined;
  const s = label.trim().toLowerCase();
  const entries = Object.entries(options).map(([key, id]) => [key.toLowerCase(), id] as const);
  for (const [key, id] of entries) if (s.startsWith(key)) return id;
  for (const [key, id] of entries) if (s.includes(key)) return id;
  return undefined;
}

export function buildLeadCustomFields(payload: TypeformWebhookPayload, map: FieldMap): LeadCustomFieldValue[] {
  const out = new Map<number, LeadCustomFieldValue>();

  const put = (fieldId: number, value?: string, enumId?: number) => {
    const v = value?.trim();
    if (!v && enumId === undefined) return;
    out.set(fieldId, {
      field_id: fieldId,
      values: [{ ...(v ? { value: v } : {}), ...(enumId !== undefined ? { enum_id: enumId } : {}) }]
    });
  };

  for (const [name, value] of Object.entries(payload.form_response.hidden ?? {})) {
    const fieldId = map.hidden[name];
    if (fieldId !== undefined && typeof value === "string") put(fieldId, value);
  }

  for (const a of payload.form_response.answers ?? []) {
    for (const rule of map.answers) {
      if (rule.ref !== a.field.ref && rule.ref !== a.field.id) continue;
      if (rule.type === "enum") put(rule.fieldId, undefined, matchEnum(a.choice?.label, rule.enum));
      else if (rule.type === "date") put(rule.fieldId, toAmoDateTime(a.date));
      else put(rule.fieldId, answerToString(a));
    }
  }

  return Array.from(out.values());
}
