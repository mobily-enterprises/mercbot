import { describe, expect, it } from "vitest";
import { highlightCode, renderRichText } from "../../src/components/mercbot/richText.js";

describe("rich bot replies", () => {
  it("renders paragraphs, lists, emphasis and links", () => {
    const html = renderRichText("Hi **there** and _Dune_.\n\n- one\n- two\n\nSee [docs](https://example.com/a).");
    expect(html).toContain("<strong>there</strong>");
    expect(html).toContain("<em>Dune</em>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain('<a href="https://example.com/a" target="_blank" rel="noopener noreferrer" class="mb-link">docs</a>');
  });

  // Opening a chat never contacts the sites its replies link to: a link fetches nothing until it's followed.
  it("loads nothing from a linked site", () => {
    const html = renderRichText("See [docs](https://example.com/a) and http://example.org/b.");
    expect(html).not.toContain("<img");
  });

  it("never passes raw HTML through", () => {
    const html = renderRichText('<script>alert(1)</script><img src=x onerror="alert(1)">');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
  });

  it("shows links into connected apps as chips with the app's logo", () => {
    const html = renderRichText("See [octo/site](https://github.com/octo/site).");
    expect(html).toContain('class="mb-link mb-link--app"');
    expect(html).toContain('src="/api/plugins/github/logo.svg?tile=1"');
    expect(html).not.toContain("favicon.ico");
  });

  it("colours string values and keywords but not keys", () => {
    expect(highlightCode('{"a": true, "b": "x"}')).toBe(
      '{&quot;a&quot;: <span class="mb-code__keyword">true</span>, &quot;b&quot;: <span class="mb-code__string">&quot;x&quot;</span>}'
    );
  });
});
