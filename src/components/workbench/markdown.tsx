import type { ReactNode } from "react";
import Link from "next/link";
import { controlHref, normaliseControlId } from "@/components/control-id";

const INLINE_PATTERN =
  /(\*\*[^*\n]+\*\*|`[^`\n]+`|\bISM-(?:\d{1,5}|[A-Z0-9]+(?:-[A-Z0-9]+)+)\b|(?<![A-Za-z0-9_])_[^_\n]+_(?![A-Za-z0-9_])|\*[^*\n]+\*)/g;

function renderControlLinks(text: string, keyPrefix: string): ReactNode {
  const parts = text.split(/(\bISM-(?:\d{1,5}|[A-Z0-9]+(?:-[A-Z0-9]+)+)\b)/g).filter(Boolean);
  if (parts.length === 1 && !/^ISM-/i.test(parts[0])) return text;
  return parts.map((part, index) => {
    const id = /^ISM-/i.test(part) ? normaliseControlId(part) : null;
    if (id) {
      return (
        <Link
          key={`${keyPrefix}-${index}`}
          href={controlHref(id)}
          className="font-semibold tabular-nums text-[var(--accent-strong)] underline decoration-[oklch(0.52_0.12_158_/_0.45)] underline-offset-2 hover:decoration-[var(--accent-strong)]"
        >
          {part}
        </Link>
      );
    }
    return <span key={`${keyPrefix}-${index}`}>{part}</span>;
  });
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(INLINE_PATTERN).filter(Boolean);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{renderControlLinks(part.slice(2, -2), `b-${index}`)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={index} className="rounded bg-[var(--paper-2)] px-1 py-0.5 text-sm">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (
      ((part.startsWith("_") && part.endsWith("_")) || (part.startsWith("*") && part.endsWith("*"))) &&
      part.length > 2
    ) {
      return <em key={index}>{renderControlLinks(part.slice(1, -1), `i-${index}`)}</em>;
    }
    if (/^ISM-/i.test(part)) {
      const id = normaliseControlId(part);
      if (id) {
        return (
          <Link
            key={index}
            href={controlHref(id)}
            className="font-semibold tabular-nums text-[var(--accent-strong)] underline decoration-[oklch(0.52_0.12_158_/_0.45)] underline-offset-2 hover:decoration-[var(--accent-strong)]"
          >
            {part}
          </Link>
        );
      }
    }
    return <span key={index}>{part}</span>;
  });
}

/** Minimal, safe markdown renderer (headings h1-h3, lists, bold, italic, inline code, ISM links) for streamed model output. */
export function MarkdownPreview({ content }: { content: string }) {
  const lines = content.split("\n");
  const elements: ReactNode[] = [];
  let listItems: string[] = [];
  let listType: "ul" | "ol" | null = null;

  function flushList() {
    if (!listItems.length || !listType) return;
    const items = listItems.map((item, index) => <li key={`${elements.length}-${index}`}>{renderInlineMarkdown(item)}</li>);
    elements.push(
      listType === "ol" ? (
        <ol key={`list-${elements.length}`} className="my-3 list-decimal space-y-1 pl-5">
          {items}
        </ol>
      ) : (
        <ul key={`list-${elements.length}`} className="my-3 list-disc space-y-1 pl-5">
          {items}
        </ul>
      ),
    );
    listItems = [];
    listType = null;
  }

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      return;
    }
    if (trimmed.startsWith("### ")) {
      flushList();
      elements.push(
        <h4 key={index} className="mb-1.5 mt-4 text-base font-bold text-[var(--ink)]">
          {renderInlineMarkdown(trimmed.replace(/^###\s+/, ""))}
        </h4>,
      );
      return;
    }
    if (trimmed.startsWith("## ")) {
      flushList();
      elements.push(
        <h3 key={index} className="mb-2 mt-5 text-lg font-bold text-[var(--ink)]">
          {renderInlineMarkdown(trimmed.replace(/^##\s+/, ""))}
        </h3>,
      );
      return;
    }
    if (trimmed.startsWith("# ")) {
      flushList();
      elements.push(
        <h2 key={index} className="mb-3 text-xl font-bold text-[var(--ink)]">
          {renderInlineMarkdown(trimmed.replace(/^#\s+/, ""))}
        </h2>,
      );
      return;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (listType !== "ul") flushList();
      listType = "ul";
      listItems.push(trimmed.replace(/^[-*]\s+/, ""));
      return;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      if (listType !== "ol") flushList();
      listType = "ol";
      listItems.push(trimmed.replace(/^\d+\.\s+/, ""));
      return;
    }
    flushList();
    elements.push(
      <p key={index} className="my-3 leading-relaxed text-[var(--ink)]">
        {renderInlineMarkdown(trimmed)}
      </p>,
    );
  });

  flushList();

  return <div>{elements}</div>;
}
