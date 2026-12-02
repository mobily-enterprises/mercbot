import { describe, expect, it } from "vitest";
import { highlightCode, renderRichText } from "../../src/components/mercbot/richText.js";

const link = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer" class="mb-link">${text}</a>`;

describe("rich bot replies", () => {
  it("renders paragraphs, lists, emphasis and links", () => {
    expect(renderRichText("Hi **there** and _Dune_.\n\n- one\n- two\n\nSee [docs](https://example.com/a).")).toBe(
      `<p>Hi <strong>there</strong> and <em>Dune</em>.</p>\n<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n<p>See ${link("https://example.com/a", "docs")}.</p>\n`
    );
  });

  // Opening a chat never contacts the sites its replies link to: a link fetches nothing until it's followed.
  it("loads nothing from a linked site", () => {
    expect(renderRichText("See [docs](https://example.com/a) and http://example.org/b.")).toBe(
      `<p>See ${link("https://example.com/a", "docs")} and ${link("http://example.org/b", "http://example.org/b")}.</p>\n`
    );
  });

  it("never passes raw HTML through", () => {
    expect(renderRichText('<script>alert(1)</script><img src=x onerror="alert(1)">')).toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>\n"
    );
  });

  it("shows links into connected apps as chips with the app's logo", () => {
    expect(renderRichText("See [octo/site](https://github.com/octo/site).")).toBe(
      '<p>See <a href="https://github.com/octo/site" target="_blank" rel="noopener noreferrer" class="mb-link mb-link--app">' +
        '<img class="mb-link__app" src="/api/plugins/github/logo.svg?tile=1" alt="" width="14" height="14">octo/site</a>.</p>\n'
    );
  });

  it("colours string values and keywords but not keys", () => {
    expect(highlightCode('{"a": true, "b": "x"}')).toBe(
      '{&quot;a&quot;: <span class="mb-code__keyword">true</span>, &quot;b&quot;: <span class="mb-code__string">&quot;x&quot;</span>}'
    );
  });
});
