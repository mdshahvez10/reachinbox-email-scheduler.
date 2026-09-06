import sanitizeHtml from "sanitize-html";
export function cleanHtml(html: string) {
  return sanitizeHtml(html, {
    allowedTags: [
      "p",
      "br",
      "strong",
      "b",
      "em",
      "i",
      "u",
      "s",
      "blockquote",
      "ul",
      "ol",
      "li",
      "h2",
      "h3",
      "hr",
    ],
    allowedAttributes: { p: ["style"], h2: ["style"], h3: ["style"] },
    allowedStyles: { "*": { "text-align": [/^(left|center|right|justify)$/] } },
  });
}
export function detectAttachment(data: Buffer): string | null {
  // PNG
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return "image/png";
  // JPEG
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return "image/jpeg";
  // PDF
  if (data.subarray(0, 5).toString() === "%PDF-")
    return "application/pdf";
  // GIF
  if (data.subarray(0, 6).toString() === "GIF87a" || data.subarray(0, 6).toString() === "GIF89a")
    return "image/gif";
  // WebP (RIFF....WEBP)
  if (
    data.subarray(0, 4).toString() === "RIFF" &&
    data.subarray(8, 12).toString() === "WEBP"
  )
    return "image/webp";
  // ZIP-based formats (DOCX, XLSX, PPTX, ODT, ODS, etc.) — PK header
  if (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04) {
    const name = data.toString("utf8", 30, Math.min(30 + 100, data.length));
    if (name.includes("word/")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (name.includes("xl/")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    if (name.includes("ppt/")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    return "application/zip";
  }
  // OLE2 compound document: DOC, XLS, PPT (legacy Office)
  if (
    data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0 &&
    data[4] === 0xa1 && data[5] === 0xb1 && data[6] === 0x1a && data[7] === 0xe1
  )
    return "application/msword";
  // Plain text — allow small text files (CSV is handled via import, so exclude)
  // We accept anything that looks like valid UTF-8 text up to 1 MB
  if (data.length <= 1048576) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(data);
      if (/^[\x09\x0a\x0d\x20-\x7e\u00a0-\ufffd]+$/.test(decoded))
        return "text/plain";
    } catch {
      // not valid utf-8 — fall through
    }
  }
  return null;
}

