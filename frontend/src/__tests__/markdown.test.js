import { describe, expect, it } from 'vitest';
import { renderSafeMarkdown } from '../utils/markdown.js';

describe('renderSafeMarkdown', () => {
  it('renders standard Markdown syntax including blockquotes and inline code without double-escaping', () => {
    const blockquoteHtml = renderSafeMarkdown('> Important quote');
    expect(blockquoteHtml).toContain('<blockquote>');
    expect(blockquoteHtml).toContain('Important quote');

    const codeHtml = renderSafeMarkdown('Use `a && b` here');
    expect(codeHtml).toContain('<code>a &amp;&amp; b</code>');
    expect(codeHtml).not.toContain('&amp;amp;');
  });

  it('neutralizes raw HTML, script tags, attribute breakouts, and javascript: URLs (XSS defense)', () => {
    const scriptHtml = renderSafeMarkdown('<script>alert(1)</script><img src=x onerror=alert(1)>');
    expect(scriptHtml).not.toContain('<script>');
    expect(scriptHtml).not.toContain('<img');
    expect(scriptHtml).toContain('&lt;script&gt;');

    const attrBreakoutHtml = renderSafeMarkdown(
      `[click](https://example.com 'foo" onmouseover="alert(1)')`
    );
    expect(attrBreakoutHtml).not.toMatch(/title="[^"]*"\s+onmouseover=/);
    expect(attrBreakoutHtml).toContain('title="foo&quot; onmouseover=&quot;alert(1)"');

    const jsLinkHtml = renderSafeMarkdown('[bad](javascript:alert(1))');
    expect(jsLinkHtml).toContain('href="#"');
    expect(jsLinkHtml).not.toContain('javascript:');

    const jsImgHtml = renderSafeMarkdown('![alt](javascript:alert(1))');
    expect(jsImgHtml).not.toContain('<img');
    expect(jsImgHtml).not.toContain('javascript:');
  });
});
