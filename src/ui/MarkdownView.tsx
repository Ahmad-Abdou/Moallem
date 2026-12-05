import React, { useMemo } from 'react';
import katex from 'katex';

interface MarkdownViewProps {
  content: string;
  className?: string;
}

type Block =
  | { type: 'code'; language: string; code: string }
  | { type: 'math'; latex: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'quote'; lines: string[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] }
  | { type: 'paragraph'; text: string }
  | { type: 'example'; title: string; body: string };

function renderKatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return '';
  }
}

function parseBlocks(raw: string): Block[] {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Example card  :::example Title … :::  (may hold math, code and lists)
    const exampleMatch = line.match(/^\s*:::\s*example\b[:\s-]*(.*)$/i);
    if (exampleMatch) {
      const bodyLines: string[] = [];
      let inFence = false;
      i++;
      while (i < lines.length) {
        if (/^\s*```/.test(lines[i])) inFence = !inFence;
        if (!inFence && /^\s*:::\s*$/.test(lines[i])) break;
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing :::
      blocks.push({ type: 'example', title: exampleMatch[1].trim(), body: bodyLines.join('\n') });
      continue;
    }

    // Fenced code block ```lang
    const fenceMatch = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || 'text';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Display math block $$ ... $$ or \[ ... \]
    const trimmed = line.trim();
    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const isDollar = trimmed.startsWith('$$');
      const closeToken = isDollar ? '$$' : '\\]';
      const openLen = 2;

      // Single-line display math: $$ ... $$
      if (trimmed.length > openLen * 2 && trimmed.endsWith(closeToken)) {
        const inner = trimmed.slice(openLen, trimmed.length - closeToken.length);
        blocks.push({ type: 'math', latex: inner });
        i++;
        continue;
      }

      // Multi-line display math
      const mathLines: string[] = [];
      const firstRest = trimmed.slice(openLen);
      if (firstRest.trim()) mathLines.push(firstRest);
      i++;
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (curTrim.endsWith(closeToken)) {
          const before = curTrim.slice(0, curTrim.length - closeToken.length);
          if (before.trim()) mathLines.push(before);
          i++;
          break;
        }
        mathLines.push(cur);
        i++;
      }
      blocks.push({ type: 'math', latex: mathLines.join('\n') });
      continue;
    }

    // Blank line
    if (!trimmed) {
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph: collect contiguous normal lines
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        /^```/.test(cur) ||
        /^:::/.test(curTrim) ||
        curTrim.startsWith('$$') ||
        curTrim.startsWith('\\[') ||
        /^(#{1,4})\s+/.test(cur) ||
        /^\s*>\s?/.test(cur) ||
        /^\s*[-*•]\s+/.test(cur) ||
        /^\s*\d+[.)]\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }

  return blocks;
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url, 'https://example.invalid');
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Tokenizes inline markdown & math safely into React nodes without ever
 * interpreting raw HTML tags from untrusted text.
 */
function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let idx = 0;
  let k = 0;

  // Pattern prioritizes inline code, display/inline math, links, bold, italic
  const tokenRegex =
    /(`[^`\n]+`|\$\$[^$\n]+\$\$|\$[^$\n]+\$|\\\([^)]+\\\)|\[[^\]]+\]\([^)\s]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_)/g;

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > idx) {
      nodes.push(text.slice(idx, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${k++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key} className="md-inline-code" dir="ltr">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('$$') && token.endsWith('$$')) {
      const html = renderKatexHtml(token.slice(2, -2), true);
      nodes.push(
        html ? (
          <span key={key} className="md-math-block" dir="ltr" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code key={key} dir="ltr">{token}</code>
        ),
      );
    } else if (
      (token.startsWith('$') && token.endsWith('$')) ||
      (token.startsWith('\\(') && token.endsWith('\\)'))
    ) {
      const inner = token.startsWith('$') ? token.slice(1, -1) : token.slice(2, -2);
      const html = renderKatexHtml(inner, false);
      nodes.push(
        html ? (
          <span key={key} className="md-math-inline" dir="ltr" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <code key={key} dir="ltr">{token}</code>
        ),
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      if (linkMatch && isSafeUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={key}
            className="md-link"
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    } else {
      nodes.push(token);
    }

    idx = match.index + token.length;
  }

  if (idx < text.length) {
    nodes.push(text.slice(idx));
  }

  return nodes;
}

export const MarkdownView: React.FC<MarkdownViewProps> = React.memo(({ content, className }) => {
  const blocks = useMemo(() => parseBlocks(content || ''), [content]);

  return (
    <div className={className ? `md-root ${className}` : 'md-root'}>
      {blocks.map((block, index) => {
        const key = `b-${index}`;
        switch (block.type) {
          case 'code':
            return (
              <div key={key} className="md-code-block" dir="ltr">
                <div className="md-code-header">
                  <span>{block.language}</span>
                </div>
                <pre className="md-pre">
                  <code>{block.code}</code>
                </pre>
              </div>
            );
          case 'math': {
            const html = renderKatexHtml(block.latex, true);
            return html ? (
              <div
                key={key}
                className="md-math-block"
                dir="ltr"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            ) : (
              <pre key={key} className="md-pre" dir="ltr">
                <code>{block.latex}</code>
              </pre>
            );
          }
          case 'heading': {
            const Tag = block.level <= 2 ? 'h3' : 'h4';
            return (
              <Tag key={key} className={`md-heading md-h${block.level}`} dir="auto">
                {renderInline(block.text, key)}
              </Tag>
            );
          }
          case 'quote':
            return (
              <blockquote key={key} className="md-quote" dir="auto">
                {block.lines.map((l, li) => (
                  <p key={`${key}-q-${li}`}>{renderInline(l, `${key}-q-${li}`)}</p>
                ))}
              </blockquote>
            );
          case 'ul':
            return (
              <ul key={key} className="md-list" dir="auto">
                {block.items.map((item, ii) => (
                  <li key={`${key}-li-${ii}`}>{renderInline(item, `${key}-li-${ii}`)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key} className="md-list md-list-ordered" dir="auto">
                {block.items.map((item, ii) => (
                  <li key={`${key}-li-${ii}`}>{renderInline(item, `${key}-li-${ii}`)}</li>
                ))}
              </ol>
            );
          case 'example': {
            const rtl = /[؀-ۿ]/.test(block.title + block.body);
            return (
              <section key={key} className="md-example" dir={rtl ? 'rtl' : 'auto'}>
                <header className="md-example-head">
                  <span className="md-example-badge" aria-hidden="true">💡</span>
                  <span className="md-example-kicker">{rtl ? 'مثال' : 'Example'}</span>
                  {block.title && (
                    <span className="md-example-title">{renderInline(block.title, `${key}-t`)}</span>
                  )}
                </header>
                <MarkdownView content={block.body} className="md-example-body" />
              </section>
            );
          }
          case 'paragraph':
            return (
              <p key={key} className="md-paragraph" dir="auto">
                {block.text.split('\n').map((line, li, arr) => (
                  <React.Fragment key={`${key}-l-${li}`}>
                    {renderInline(line, `${key}-l-${li}`)}
                    {li < arr.length - 1 && <br />}
                  </React.Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
});

MarkdownView.displayName = 'MarkdownView';
