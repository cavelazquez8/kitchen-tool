import { Fragment, memo } from 'react';

function inline(text: string) {
  return text.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*)/g).map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (link) {
      try {
        const url = new URL(link[2]);
        if (!url.username && !url.password)
          return (
            <a href={url.href} target="_blank" rel="noreferrer" key={index}>
              {link[1]}
            </a>
          );
      } catch {
        /* Keep malformed links as readable text. */
      }
    }
    if (part.startsWith('**') && part.endsWith('**'))
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    return <Fragment key={index}>{part}</Fragment>;
  });
}

interface Block {
  kind: 'text' | 'heading' | 'bullets' | 'steps';
  lines: string[];
  /** Steps keep the number that was written, even when other text separates them. */
  start?: number;
}

function blocks(text: string): Block[] {
  const result: Block[] = [];
  let joined = false;
  for (const line of text.split('\n')) {
    if (!line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      joined = false;
      continue;
    }
    const last = result.at(-1);
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    const step = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
    const kind = heading ? 'heading' : step ? 'steps' : bullet ? 'bullets' : 'text';
    const content = heading?.[1] ?? step?.[2] ?? bullet?.[1] ?? line;
    // Lists continue across blank lines; paragraphs do not.
    if (last?.kind === kind && kind !== 'heading' && (joined || kind !== 'text'))
      last.lines.push(content);
    else result.push({ kind, lines: [content], ...(step ? { start: Number(step[1]) } : {}) });
    joined = true;
  }
  return result;
}

/** Render the small formatting vocabulary used in conversation without inserting HTML. */
export const ConversationText = memo(function ConversationText({ text }: { text: string }) {
  return (
    <div className="conversation-text">
      {blocks(text).map(({ kind, lines, start }, index) => {
        const items = lines.map((line, item) => <li key={item}>{inline(line)}</li>);
        if (kind === 'heading') return <h3 key={index}>{inline(lines[0])}</h3>;
        if (kind === 'bullets') return <ul key={index}>{items}</ul>;
        if (kind === 'steps')
          return (
            <ol key={index} start={start}>
              {items}
            </ol>
          );
        return <p key={index}>{inline(lines.join('\n'))}</p>;
      })}
    </div>
  );
});
