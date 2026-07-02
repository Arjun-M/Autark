function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function fmtInline(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, (m, c) => {
      if (/[<>]/.test(c)) return m;
      return `<i>${c}</i>`;
    })
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\|\|(.+?)\|\|/g, "<tg-spoiler>$1</tg-spoiler>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}

export function md2html(text: string): string {
  const blocks: string[] = [];

  text = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const c = esc(code.replace(/^\n+|\n+$/g, ""));
    blocks.push(lang ? `<pre><code class="language-${esc(lang)}">${c}</code></pre>` : `<pre><code>${c}</code></pre>`);
    return `\x00B${blocks.length - 1}\x00`;
  });

  text = text.replace(/`([^`]+)`/g, (_, c) => {
    blocks.push(`<code>${esc(c)}</code>`);
    return `\x00B${blocks.length - 1}\x00`;
  });

  text = esc(text);
  text = fmtInline(text);

  text = text.replace(/(?<=^|\n)#{1,3}\s+(.+)/g, "<b>$1</b>");
  text = text.replace(/(?<=^|\n)[-*]\s+(.+)/g, "\u2022 $1");
  text = text.replace(/(?<=^|\n)\d+\.\s+(.+)/g, "\u2022 $1");

  blocks.forEach((b, i) => { text = text.replace(`\x00B${i}\x00`, b); });

  return text;
}