import { describe, it, expect } from "vitest";
import { cleanHtml, detectAttachment } from "../server/content";
describe("rich email HTML safety", () => {
  it("retains the editor formatting supported by SMTP", () =>
    expect(
      cleanHtml(
        "<h2>Heading</h2><p><strong>Bold</strong> <em>italic</em> <u>underlined</u></p><ul><li>Item</li></ul>",
      ),
    ).toContain("<strong>Bold</strong>"));
  it("removes scripts, event handlers, iframes and external images", () => {
    const html = cleanHtml(
      '<p onclick="steal()">Hello</p><script>steal()</script><img src="https://tracker.example/x"><iframe src="https://bad.example"></iframe>',
    );
    expect(html).toBe("<p>Hello</p>");
  });
  it("preserves text alignment while stripping arbitrary styles", () =>
    expect(
      cleanHtml(
        '<p style="text-align:center;position:fixed;background:url(https://bad.example)">Hello</p>',
      ),
    ).toBe('<p style="text-align:center">Hello</p>'));
  it("strips javascript links", () =>
    expect(cleanHtml('<a href="javascript:alert(1)">Example</a>')).toBe(
      "Example",
    ));
});
describe("attachment type checks", () => {
  it("recognizes PNG from bytes", () =>
    expect(
      detectAttachment(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    ).toBe("image/png"));
  it("recognizes JPEG from bytes", () =>
    expect(detectAttachment(Buffer.from([255, 216, 255, 224]))).toBe(
      "image/jpeg",
    ));
  it("recognizes PDF from bytes", () =>
    expect(detectAttachment(Buffer.from("%PDF-1.7"))).toBe("application/pdf"));
  it("rejects renamed HTML and SVG", () => {
    expect(detectAttachment(Buffer.from("<html>attack</html>"))).toBeNull();
    expect(detectAttachment(Buffer.from('<svg onload="alert(1)">'))).toBeNull();
  });
});
