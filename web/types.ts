import type { EmailRow, User, Attachment } from "../shared/contracts";
export type Session = {
  user: User | null;
  csrfToken: string;
  config: {
    googleConfigured: boolean;
    slackConfigured: boolean;
    minDelayMs: number;
    maxHourlyLimit: number;
    maxRecipients: number;
  };
};
export type View = "scheduled" | "sent" | "review";
export type Details = EmailRow & {
  body: string;
  body_html: string | null;
  sender_name: string;
  attachments: Attachment[];
  attempts: {
    number: number;
    status: string;
    started_at: string;
    preview_url: string | null;
    error_code: string | null;
  }[];
};
