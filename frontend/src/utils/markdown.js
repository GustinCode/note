import { marked } from 'marked';

export function escapeHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeUrl(href) {
  if (!href) return false;
  const trimmed = String(href).trim().toLowerCase();
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('/')
  );
}

const safeRenderer = new marked.Renderer();

// Escape all raw HTML blocks/inline HTML without breaking Markdown syntax like blockquotes or code blocks
safeRenderer.html = ({ text }) => escapeHtml(text);

safeRenderer.link = function ({ href, title, tokens }) {
  const safeHref = isSafeUrl(href) ? href : '#';
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  const inner = this.parser.parseInline(tokens);
  return `<a href="${escapeHtml(safeHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${inner}</a>`;
};

safeRenderer.image = ({ href, title, text }) => {
  if (!isSafeUrl(href)) return escapeHtml(text || '');
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text || '')}"${titleAttr} style="max-width:100%" />`;
};

export function renderSafeMarkdown(md) {
  return marked.parse(String(md ?? ''), { breaks: true, renderer: safeRenderer });
}
