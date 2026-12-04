import React from 'react';

/** Small safe markdown renderer: builds React nodes, never raw HTML. */
const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g;

function inline(text: string, onOpen: (url: string) => void): React.ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (/^`[^`]+`$/.test(part)) {
      return (
        <code key={i} className="px-1 py-px rounded bg-raise font-mono text-[12px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    const url = link?.[2] ?? (/^https?:\/\//.test(part) ? part : null);
    if (url) {
      return (
        <button key={i} type="button" title={url} onClick={() => onOpen(url)} className="text-ink underline decoration-mute underline-offset-2 hover:decoration-ink text-left break-words">
          {link?.[1] ?? url}
        </button>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export const Markdown: React.FC<{ text: string; onOpen: (url: string) => void }> = React.memo(({ text, onOpen }) => {
  const lines = text.replace(/\r/g, '').split('\n');
  const out: React.ReactNode[] = [];
  const render = (s: string) => inline(s, onOpen);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(
        <pre key={i} className="p-3 rounded-lg bg-panel border border-line overflow-x-auto font-mono text-[12px] leading-relaxed">
          {code.join('\n')}
        </pre>
      );
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      out.push(
        <div key={i} className={`font-semibold text-ink ${h[1].length <= 2 ? 'text-[14.5px] tracking-[-0.01em] pt-1' : 'text-[13.5px]'}`}>
          {render(h[2])}
        </div>
      );
      continue;
    }
    if (/^\s*\|/.test(line) && /^\s*\|[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] || '')) {
      const head = cells(line);
      const body: string[][] = [];
      i++;
      while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1])) body.push(cells(lines[++i]));
      out.push(
        <div key={i} className="overflow-x-auto">
          <table className="text-[12.5px] border-collapse tnum">
            <thead>
              <tr>{head.map((c, j) => <th key={j} className="border-b border-line px-2.5 py-1.5 text-left font-medium text-mute">{render(c)}</th>)}</tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k}>{r.map((c, j) => <td key={j} className="border-b border-line px-2.5 py-1.5 align-top">{render(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      out.push(
        <div key={i} className="flex gap-2" style={{ paddingLeft: Math.min(item[1].length, 6) * 4 }}>
          <span className="text-mute shrink-0">{/\d/.test(item[2]) ? item[2] : '•'}</span>
          <span className="min-w-0 break-words">{render(item[3])}</span>
        </div>
      );
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) out.push(<hr key={i} className="border-line" />);
    else if (line.trim()) out.push(<p key={i} className="break-words">{render(line)}</p>);
  }
  return <div className="text-[13.5px] leading-relaxed space-y-2 select-text">{out}</div>;
});
