import { parse } from "csv-parse/sync";
import { z } from "zod";
export function parseLeads(content: string, filename: string, max: number) {
  let values: { row: number; value: string }[];
  if (filename.toLowerCase().endsWith(".csv")) {
    const rows = parse(content, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
    }) as string[][];
    if (!rows.length)
      return {
        recipients: [],
        invalidSamples: [],
        invalidCount: 0,
        duplicateCount: 0,
      };
    const col = rows[0].findIndex((v) => v.trim().toLowerCase() === "email");
    if (col < 0)
      throw new Error(
        "CSV must have an email column. TXT files use one address per line.",
      );
    values = rows.slice(1).map((r, i) => ({ row: i + 2, value: r[col] || "" }));
  } else if (filename.toLowerCase().endsWith(".txt")) {
    values = content
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .map((v, i) => ({ row: i + 1, value: v.trim() }))
      .filter((r) => r.value);
  } else throw new Error("Upload a .csv or .txt file.");
  if (values.length > max) throw new Error(`Maximum ${max} rows per upload.`);
  const recipients: string[] = [];
  const seen = new Set<string>();
  const invalidSamples: { row: number; value: string }[] = [];
  let invalidCount = 0,
    duplicateCount = 0;
  for (const r of values) {
    const value = r.value.trim().toLowerCase();
    if (!z.email().safeParse(value).success || value.length > 254) {
      invalidCount++;
      if (invalidSamples.length < 5)
        invalidSamples.push({ ...r, value: r.value.slice(0, 100) });
      continue;
    }
    if (seen.has(value)) {
      duplicateCount++;
      continue;
    }
    seen.add(value);
    recipients.push(value);
  }
  return { recipients, invalidSamples, invalidCount, duplicateCount };
}
export function hourWindow(now: number) {
  const start = Math.floor(now / 3600000) * 3600000;
  return { start, end: start + 3600000 };
}
export function retryDelay(attempt: number) {
  return Math.min(300000, 5000 * 2 ** Math.max(0, attempt - 1));
}
export function classifySmtpError(error: {
  code?: string;
  command?: string;
  responseCode?: number;
}): "retry" | "failed" | "unknown" {
  if (error.responseCode) {
    if (error.responseCode >= 500) return "failed";
    if (error.responseCode >= 400) return "retry";
  }
  if (error.code === "EAUTH" || error.code === "EENVELOPE") return "failed";
  if (
    ["CONN", "EHLO", "HELO", "AUTH", "MAIL FROM", "RCPT TO"].includes(
      error.command || "",
    )
  )
    return "retry";
  // Transport errors during or after DATA might follow acceptance.
  return "unknown";
}
