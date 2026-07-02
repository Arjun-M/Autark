import React from 'react';

// Safely parse inline markdown formatting (bold, italic, code, links)
export const parseInlineMarkdown = (text) => {
  if (!text) return null;
  
  // Match bold (**), italic (*), inline code (`), and links ([text](url))
  const regex = /(\*\*[\s\S]*?\*\*|\*[\s\S]*?\*|`[\s\S]*?`|\[[\s\S]*?\]\([\s\S]*?\))/g;
  const parts = String(text).split(regex);
  
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index} style={{ color: 'var(--ink-bright)' }}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code 
          key={index} 
          className="chat-inline-code" 
          style={{ 
            background: 'var(--bg-deep)', 
            padding: '2px 6px', 
            borderRadius: '4px', 
            fontSize: '0.9em', 
            border: '1px solid var(--hairline-soft)', 
            color: 'var(--accent)', 
            fontFamily: 'var(--font-mono)' 
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const mid = part.indexOf('](');
      const linkText = part.slice(1, mid);
      const url = part.slice(mid + 2, -1);
      return (
        <a 
          key={index} 
          href={url} 
          target="_blank" 
          rel="noopener noreferrer" 
          style={{ color: 'var(--accent)', textDecoration: 'underline' }}
        >
          {linkText}
        </a>
      );
    }
    return part;
  });
};

// Render full markdown documents including code blocks, headers, lists, and tables
export const renderMarkdown = (content) => {
  if (!content) return null;

  // 1. Split content by fenced code blocks first
  const blocks = String(content).split(/(```[\s\S]*?```)/g);

  return blocks.map((block, blockIdx) => {
    if (block.startsWith('```')) {
      const lines = block.split('\n');
      const langLine = lines[0].replace('```', '').trim();
      const code = lines.slice(1, -1).join('\n');
      
      const handleCopy = (e) => {
        navigator.clipboard.writeText(code);
        const btn = e.target;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy'; }, 2000);
      };

      return (
        <div key={blockIdx} className="code-block-container animate-fade-in">
          <div className="code-block-header">
            <span className="code-block-lang">{langLine || 'code'}</span>
            <button type="button" className="code-block-copy" onClick={handleCopy}>
              Copy
            </button>
          </div>
          <pre className="code-block-body"><code>{code}</code></pre>
        </div>
      );
    }

    // 2. Parse non-code blocks line-by-line
    const lines = block.split('\n');
    const elements = [];
    let currentTable = null;
    let currentList = null; // { type: 'ul' | 'ol', items: [] }

    const flushList = (key) => {
      if (currentList) {
        const Tag = currentList.type;
        elements.push(
          <Tag key={`list_${key}`} className={`markdown-list-${currentList.type}`}>
            {currentList.items.map((item, idx) => (
              <li key={idx}>{parseInlineMarkdown(item)}</li>
            ))}
          </Tag>
        );
        currentList = null;
      }
    };

    const flushTable = (key) => {
      if (currentTable) {
        elements.push(
          <div key={`table_container_${key}`} className="markdown-table-wrapper">
            <table className="markdown-table">
              <thead>
                <tr>
                  {currentTable.headers.map((h, idx) => (
                    <th key={idx}>{parseInlineMarkdown(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {currentTable.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx}>{parseInlineMarkdown(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        currentTable = null;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      // Skip table separators (e.g. |---|---|)
      if (trimmed.startsWith('|') && /^[|\s-:]+$/.test(trimmed)) {
        continue;
      }

      // ── Handle Table Lines ──
      if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
        flushList(i);
        
        const cells = trimmed
          .split('|')
          .slice(1, -1)
          .map(c => c.trim());

        if (!currentTable) {
          currentTable = { headers: cells, rows: [] };
        } else {
          currentTable.rows.push(cells);
        }
        continue;
      } else {
        flushTable(i);
      }

      // ── Handle Unordered List Items ──
      if (trimmed.startsWith('- ') || trimmed.startsWith('* ') || trimmed.startsWith('+ ')) {
        const listText = trimmed.slice(2);
        if (!currentList || currentList.type !== 'ul') {
          flushList(i);
          currentList = { type: 'ul', items: [listText] };
        } else {
          currentList.items.push(listText);
        }
        continue;
      }

      // ── Handle Ordered List Items ──
      const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)/);
      if (orderedMatch) {
        const listText = orderedMatch[2];
        if (!currentList || currentList.type !== 'ol') {
          flushList(i);
          currentList = { type: 'ol', items: [listText] };
        } else {
          currentList.items.push(listText);
        }
        continue;
      }

      // If we reach here, it's a standard line, so flush active lists
      flushList(i);

      // ── Handle Headers ──
      if (trimmed.startsWith('#')) {
        const hMatch = trimmed.match(/^(#{1,6})\s+(.*)/);
        if (hMatch) {
          const depth = hMatch[1].length;
          const text = hMatch[2];
          const Tag = `h${depth}`;
          elements.push(
            <Tag key={i} className={`markdown-header-${depth}`}>
              {parseInlineMarkdown(text)}
            </Tag>
          );
          continue;
        }
      }

      // ── Handle Blockquotes ──
      if (trimmed.startsWith('>')) {
        elements.push(
          <blockquote key={i} className="markdown-blockquote">
            {parseInlineMarkdown(line.slice(1).trim())}
          </blockquote>
        );
        continue;
      }

      // ── Default Paragraph Line ──
      if (trimmed) {
        elements.push(
          <p key={i} className="markdown-paragraph">
            {parseInlineMarkdown(line)}
          </p>
        );
      } else {
        elements.push(<div key={i} className="markdown-spacing" style={{ height: '8px' }} />);
      }
    }

    // Flush any leftover lists/tables at the end of block
    flushList(lines.length);
    flushTable(lines.length);

    return <React.Fragment key={blockIdx}>{elements}</React.Fragment>;
  });
};
