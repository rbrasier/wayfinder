import { RETENTION_WINDOW_KEYS, type RetentionPolicy, type RetentionTargetKey } from "@wayfinder/domain";

export const KEEP_FOREVER_LABEL = "Keep forever";

// `0` is not "delete immediately" — it disables the sweep. Reading it as a
// number in a box labelled "days" invites exactly the wrong conclusion, so the
// UI never shows a bare 0.
export const windowLabel = (retentionDays: number): string => {
  if (retentionDays <= 0) return KEEP_FOREVER_LABEL;
  if (retentionDays === 1) return "1 day";
  return `${retentionDays} days`;
};

export interface RetentionRow {
  key: string;
  label: string;
  retentionDays: number;
  windowLabel: string;
  isSweeping: boolean;
  note: string | null;
}

const OBSERVATION_NOTE =
  "Holds evidence quoted from real sessions, and is not deleted when a chat is. This window is the only thing that removes it.";

// What a window covers beyond its name, said on the card rather than left for an
// admin to infer.
const NOTES: Partial<Record<RetentionTargetKey, string>> = {
  ai_flow_observations: OBSERVATION_NOTE,
  app_session_messages: "Also covers finished tasks sent to agents.",
};

export const retentionRows = (policies: RetentionPolicy[]): RetentionRow[] =>
  policies.filter((policy) => RETENTION_WINDOW_KEYS.some((key) => key === policy.key)).map((policy) => ({
    key: policy.key,
    label: policy.label,
    retentionDays: policy.retentionDays,
    windowLabel: windowLabel(policy.retentionDays),
    isSweeping: policy.retentionDays > 0,
    note: NOTES[policy.key] ?? null,
  }));

// An admin typing into a "days" box can leave it empty mid-edit; that is not a
// request to delete everything, so it reads as keep-forever rather than as an
// error the moment they clear the field.
export const parseWindowInput = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (trimmed === "") return 0;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
};

export const LEGAL_HOLD_NOTE =
  "A legal hold always wins: a chat under hold is never swept, whatever these windows say.";
