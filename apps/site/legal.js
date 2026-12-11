// CR-B / CR-D: public legal pages. They show only the current published version from the
// database, never drafts. With nothing published they say the document is being prepared.
const LEGAL_URL =
  'https://habitta-api-prod.aragondaniel91.workers.dev/public/v1/legal/current?lang=es';
const container = document.querySelector('#legal-document');
const kind = document.body.dataset.legalKind;

const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Minimal Markdown: headings, paragraphs, lists, bold and blockquotes. Input is escaped first, so
// nothing in the document can inject markup.
const renderMarkdown = (markdown) => {
  const blocks = markdown.replace(/\r\n/g, '\n').split(/\n{2,}/);
  return blocks
    .map((block) => {
      const text = escapeHtml(block.trim()).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      if (!text) return '';
      const heading = text.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        const level = Math.min(heading[1].length + 1, 4);
        return `<h${level}>${heading[2]}</h${level}>`;
      }
      if (/^&gt;\s?/.test(text))
        return `<blockquote>${text.replace(/^&gt;\s?/gm, '')}</blockquote>`;
      const lines = text.split('\n');
      if (lines.every((line) => /^(\d+\.|-)\s+/.test(line))) {
        const ordered = /^\d+\./.test(lines[0]);
        const items = lines.map((line) => `<li>${line.replace(/^(\d+\.|-)\s+/, '')}</li>`).join('');
        return ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
      }
      return `<p>${lines.join('<br />')}</p>`;
    })
    .join('');
};

const showPending = () => {
  if (!container) return;
  container.innerHTML =
    '<p class="legal-pending">Este documento está en preparación y todavía no ha sido publicado. Si tienes preguntas, escríbenos a <a href="mailto:hola@mihabitta.com">hola@mihabitta.com</a>.</p>';
};

(async () => {
  if (!container || (kind !== 'terms' && kind !== 'privacy')) return;
  try {
    const response = await fetch(LEGAL_URL, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('unavailable');
    const payload = await response.json();
    const doc = Array.isArray(payload.documents)
      ? payload.documents.find((item) => item.kind === kind)
      : null;
    if (!doc) return showPending();
    const effective = new Date(doc.effective_at).toLocaleDateString('es-VE', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    container.innerHTML =
      `<p class="legal-meta">Versión ${escapeHtml(doc.version)} · vigente desde el ${escapeHtml(effective)}</p>` +
      renderMarkdown(doc.body_markdown) +
      `<p class="legal-meta">Huella de integridad (SHA-256): <code>${escapeHtml(doc.content_sha256)}</code></p>`;
    const title = document.querySelector('#legal-title');
    if (title) title.textContent = doc.title;
  } catch {
    showPending();
  }
})();
