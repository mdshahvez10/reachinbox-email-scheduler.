import { describe, it, expect } from "vitest";
import {
  parseLeads,
  hourWindow,
  retryDelay,
  classifySmtpError,
} from "../server/domain";
import { campaignSchema } from "../shared/contracts";
describe("lead import validation", () => {
  it("parses quoted CSV and deduplicates without altering plus tags", () => {
    const r = parseLeads(
      'name,email\n"Doe, Jane",Jane+news@Example.com\nJane,jane+news@example.com\nBad,not-an-email',
      "leads.csv",
      1000,
    );
    expect(r.recipients).toEqual(["jane+news@example.com"]);
    expect(r.duplicateCount).toBe(1);
    expect(r.invalidCount).toBe(1);
    expect(r.invalidSamples[0].row).toBe(4);
  });
  it("handles TXT BOM, CRLF and whitespace", () =>
    expect(
      parseLeads(
        "\uFEFF one@example.com\r\n\r\ntwo@example.com ",
        "leads.txt",
        1000,
      ).recipients,
    ).toEqual(["one@example.com", "two@example.com"]));
  it("requires a named email column", () =>
    expect(() =>
      parseLeads("address\na@example.com", "leads.csv", 1000),
    ).toThrow("email column"));
  it("rejects malformed quoted CSV", () =>
    expect(() => parseLeads('email\n"broken', "leads.csv", 1000)).toThrow());
  it("rejects oversized recipient sets before scheduling", () =>
    expect(() =>
      parseLeads("a@example.com\nb@example.com", "leads.txt", 1),
    ).toThrow("Maximum"));
  it("rejects unsupported files", () =>
    expect(() => parseLeads("anything", "leads.exe", 1000)).toThrow(
      ".csv or .txt",
    ));
});
describe("quota window and retries", () => {
  it("shares an exact UTC window up to the boundary", () => {
    const end = Date.parse("2026-09-07T11:00:00Z");
    expect(hourWindow(end - 1)).toEqual({ start: end - 3600000, end });
    expect(hourWindow(end).start).toBe(end);
  });
  it("bounds exponential retry delay", () => {
    expect(retryDelay(1)).toBe(5000);
    expect(retryDelay(3)).toBe(20000);
    expect(retryDelay(100)).toBe(300000);
  });
  it("never blindly retries an ambiguous DATA timeout", () =>
    expect(classifySmtpError({ code: "ETIMEDOUT", command: "DATA" })).toBe(
      "unknown",
    ));
  it("retries a definite SMTP temporary rejection", () =>
    expect(classifySmtpError({ responseCode: 451, command: "DATA" })).toBe(
      "retry",
    ));
  it("fails a permanent SMTP rejection", () =>
    expect(classifySmtpError({ responseCode: 550 })).toBe("failed"));
  it("can safely retry a connection setup failure", () =>
    expect(classifySmtpError({ code: "ECONNECTION", command: "CONN" })).toBe(
      "retry",
    ));
});
describe("schedule contract", () => {
  const valid = {
    senderId: "16ed94d3-0466-4d2c-ae48-f48646a6e791",
    importId: "43d06e09-1292-4b60-8c7d-e4a8d554ef8b",
    subject: "Hello",
    body: "Test",
    startAt: "2026-09-07T10:00:00+05:30",
    delayMs: 2000,
    hourlyLimit: 200,
  };
  it("accepts an explicit timezone offset", () =>
    expect(campaignSchema.safeParse(valid).success).toBe(true));
  it("rejects timezone-free timestamps", () =>
    expect(
      campaignSchema.safeParse({ ...valid, startAt: "2026-09-07T10:00" })
        .success,
    ).toBe(false));
  it("rejects header injection", () =>
    expect(
      campaignSchema.safeParse({
        ...valid,
        subject: "Hello\r\nBcc: attacker@example.com",
      }).success,
    ).toBe(false));
  it("rejects zero rate limit", () =>
    expect(campaignSchema.safeParse({ ...valid, hourlyLimit: 0 }).success).toBe(
      false,
    ));
});
