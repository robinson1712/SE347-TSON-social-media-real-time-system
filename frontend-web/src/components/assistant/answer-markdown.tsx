/* Presentation · answer formatting · render validated text and internal place links. */

import Link from "next/link";
import type { ReactNode } from "react";
import { isPlaceHref } from "@/lib/chatbot-contract";
import styles from "./assistant.module.css";

type ListItem = { text: string; children: string[] };
type Block =
  | { paragraph: string }
  | { heading: { level: 3 | 4; text: string } }
  | { bullets: ListItem[] }
  | { ordered: ListItem[] }
  | { code: string }
  | { table: { headers: string[]; rows: string[][] } };

// Matches "- Cafe". Skips "Cafe".
const BULLET_LINE = /^(\s*)[-+*]\s+(\S.*)$/;
// Matches "1. Cafe". Skips "1.2".
const ORDERED_LINE = /^(\s*)\d+[.)]\s+(\S.*)$/;
// Matches "# Heading" through "###### Heading".
const HEADING_LINE = /^(#{1,6})\s+(\S.*)$/;
// Matches fenced code block delimiter ``` or ```lang.
const CODE_FENCE = /^```/;
// Matches Markdown table divider row like "| --- | :---: |".
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
// Matches LF and CRLF. Skips a lone CR.
const LINE_BREAK = /\r?\n/;
// Matches an escaped "*" in a label. Skips a plain "*".
const ESCAPED_LABEL_MARKER = /\\([\[\]*_`~\\])/g;
// Matches `code`, **bold**, *italic* (non-greedy single line), or [label](href) / ![alt](src).
const INLINE_TOKEN =
  /`([^`\n]+)`|\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|\*(?=\S)([^*\n]+?)(?<=\S)\*|(!?)\[((?:\\.|[^\[\]\\\n])*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)/g;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map(cell => cell.trim());
}

function blocks(text: string): Block[] {
  const result: Block[] = [];
  const lines = text.split(LINE_BREAK);
  let paragraph: string[] = [];
  let bulletList: ListItem[] | undefined;
  let orderedList: ListItem[] | undefined;
  let rootIndent = 0;

  function flushParagraph() {
    if (paragraph.length) result.push({ paragraph: paragraph.join("\n") });
    paragraph = [];
  }

  function resetLists() {
    bulletList = undefined;
    orderedList = undefined;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (CODE_FENCE.test(line.trim())) {
      flushParagraph();
      resetLists();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !CODE_FENCE.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      result.push({ code: codeLines.join("\n") });
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      continue;
    }

    const heading = HEADING_LINE.exec(line.trim());
    if (heading) {
      flushParagraph();
      resetLists();
      const level = heading[1].length <= 2 ? 3 : 4;
      result.push({ heading: { level, text: heading[2].trim() } });
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      flushParagraph();
      resetLists();
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      i--;
      result.push({ table: { headers, rows } });
      continue;
    }

    const bullet = BULLET_LINE.exec(line);
    if (bullet) {
      const [, indent, content] = bullet;
      flushParagraph();
      const orderedParent = orderedList && indent.length > rootIndent ? orderedList.at(-1) : undefined;
      if (orderedParent) {
        orderedParent.children.push(content);
        continue;
      }
      orderedList = undefined;
      if (!bulletList) {
        bulletList = [];
        rootIndent = indent.length;
        result.push({ bullets: bulletList });
      }
      const parent = bulletList.at(-1);
      if (indent.length > rootIndent && parent) parent.children.push(content);
      else {
        rootIndent = indent.length;
        bulletList.push({ text: content, children: [] });
      }
      continue;
    }

    const ordered = ORDERED_LINE.exec(line);
    if (ordered) {
      const [, indent, content] = ordered;
      flushParagraph();
      bulletList = undefined;
      if (!orderedList) {
        orderedList = [];
        rootIndent = indent.length;
        result.push({ ordered: orderedList });
      }
      const parent = orderedList.at(-1);
      if (indent.length > rootIndent && parent) parent.children.push(content);
      else {
        rootIndent = indent.length;
        orderedList.push({ text: content, children: [] });
      }
      continue;
    }

    resetLists();
    paragraph.push(line);
  }
  flushParagraph();
  return result;
}

function unescapeLabel(label: string): string {
  return label.replace(ESCAPED_LABEL_MARKER, "$1");
}

function inline(text: string, allowLinks = true): ReactNode[] {
  const output: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(INLINE_TOKEN)) {
    const [token, code, bold, italic, image, label, href] = match;
    const start = match.index;
    output.push(unescapeLabel(text.slice(offset, start)));
    offset = start + token.length;
    if (code !== undefined) output.push(<code key={start}>{code}</code>);
    else if (bold !== undefined) output.push(<strong key={start}>{inline(bold, allowLinks)}</strong>);
    else if (italic !== undefined) output.push(<em key={start}>{inline(italic, allowLinks)}</em>);
    else if (allowLinks && !image && isPlaceHref(href)) output.push(<Link key={start} href={href}>{inline(label, false)}</Link>);
    else output.push(unescapeLabel(label));
  }
  output.push(unescapeLabel(text.slice(offset)));
  return output;
}

// Only these elements can be emitted. The model's labels and all other input stay React text nodes.
export function AnswerMarkdown({ text }: { text: string }) {
  return <div className={styles.markdown}>{blocks(text).map((block, index) => {
    if ("paragraph" in block) return <p key={index}>{inline(block.paragraph)}</p>;
    if ("heading" in block) {
      return block.heading.level === 3
        ? <h3 key={index}>{inline(block.heading.text)}</h3>
        : <h4 key={index}>{inline(block.heading.text)}</h4>;
    }
    if ("code" in block) {
      return <pre key={index}><code>{block.code}</code></pre>;
    }
    if ("table" in block) {
      return (
        <div key={index} className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                {block.table.headers.map((header, hIdx) => (
                  <th key={hIdx} scope="col">{inline(header)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.table.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {block.table.headers.map((_, cIdx) => (
                    <td key={cIdx}>{inline(row[cIdx] ?? "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if ("ordered" in block) {
      return (
        <ol key={index}>{block.ordered.map((entry, position) => (
          <li key={position}>
            {inline(entry.text)}
            {entry.children.length > 0 && <ul>{entry.children.map((child, item) => (
              <li key={item}>{inline(child)}</li>
            ))}</ul>}
          </li>
        ))}</ol>
      );
    }
    return (
      <ul key={index}>{block.bullets.map((bullet, position) => (
        <li key={position}>
          {inline(bullet.text)}
          {bullet.children.length > 0 && <ul>{bullet.children.map((child, item) => (
            <li key={item}>{inline(child)}</li>
          ))}</ul>}
        </li>
      ))}</ul>
    );
  })}</div>;
}
