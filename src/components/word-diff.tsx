import { diffWords } from "@/lib/word-diff";

export { diffWords };

/**
 * Inline before/after rendering. Removed words are struck through and added
 * words underlined, so the change is not conveyed by colour alone.
 */
export function WordDiff({ before, after }: { before: string; after: string }) {
  const ops = diffWords(before, after);
  return (
    <p className="m-0 max-w-[80ch] leading-relaxed text-[var(--ink)]">
      {ops.map((op, index) => {
        if (op.kind === "same") return <span key={index}>{op.text}</span>;
        if (op.kind === "remove") {
          return (
            <del
              key={index}
              className="rounded-sm bg-[oklch(0.925_0.045_31)] px-0.5 text-[oklch(0.37_0.09_31)] decoration-[oklch(0.5_0.12_31)]"
            >
              <span className="sr-only">[removed: </span>
              {op.text}
              <span className="sr-only">]</span>
            </del>
          );
        }
        return (
          <ins
            key={index}
            className="rounded-sm bg-[oklch(0.925_0.05_158)] px-0.5 text-[oklch(0.32_0.09_158)] underline decoration-2 underline-offset-2"
          >
            <span className="sr-only">[added: </span>
            {op.text}
            <span className="sr-only">]</span>
          </ins>
        );
      })}
    </p>
  );
}
