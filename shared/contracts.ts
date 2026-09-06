import { z } from "zod";
export const campaignSchema = z.object({
  senderId: z.uuid(),
  importId: z.uuid(),
  acceptValidOnly: z.boolean().default(false),
  subject: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((s) => !/[\r\n]/.test(s), "Subject cannot contain line breaks"),
  body: z.string().min(1).max(100000),
  bodyHtml: z.string().max(200000).optional(),
  attachmentIds: z.array(z.uuid()).max(3).default([]),
  startAt: z.iso.datetime({ offset: true }),
  delayMs: z.number().int().positive().max(3600000),
  hourlyLimit: z.number().int().positive().max(100000),
});
export const senderSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().max(254),
  password: z.string().min(1).max(500),
  hourlyLimit: z.number().int().positive(),
  minDelayMs: z.number().int().positive(),
});
export type User = {
  id: string;
  email: string;
  name: string;
  avatar_url: string | null;
  admin: boolean;
};
export type Sender = {
  id: string;
  name: string;
  email: string;
  hourly_limit: number;
  min_delay_ms: number;
  paused: boolean;
};
export type EmailRow = {
  id: string;
  recipient: string;
  subject: string;
  status: string;
  requested_at: string;
  next_attempt_at: string;
  sent_at: string | null;
  finished_at: string | null;
  defer_reason: string | null;
  last_error: string | null;
  sender_email: string;
  body_preview: string;
  starred: boolean;
};
export type ImportResult = {
  id: string;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  invalidSamples: { row: number; value: string }[];
  recipientsPreview: string[];
};
export type Attachment = {
  id: string;
  filename: string;
  content_type: string;
  size: number;
};
export type SlackState = {
  connected: boolean;
  team_name?: string;
  channel_name?: string;
};
