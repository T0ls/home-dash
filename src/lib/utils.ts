export { cn } from "cn"

export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export const strList = (v: unknown) =>
  Array.isArray(v) ? v.map(str).filter((x): x is string => Boolean(x)) : undefined;

// Case- and Unicode-form-insensitive comparison for names and groups.
export const norm = (s: string) => s.normalize("NFC").trim().toLowerCase();
