// Leaf module: pure word-level LCS diff (no React/Next imports so `node --test` can load it directly).

export type WordDiffOp = { kind: "same" | "add" | "remove"; text: string };

export const WORD_DIFF_MAX_CELLS = 250_000;

/** Word-level LCS diff. Falls back to whole-block replace for very long inputs. */
export function diffWords(before: string, after: string): WordDiffOp[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];
  if (!before) return [{ kind: "add", text: after }];
  if (!after) return [{ kind: "remove", text: before }];

  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > WORD_DIFF_MAX_CELLS) {
    return [
      { kind: "remove", text: before },
      { kind: "add", text: after },
    ];
  }

  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = new Uint32Array(rows * cols);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] =
        a[i] === b[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }

  const ops: WordDiffOp[] = [];
  const push = (kind: WordDiffOp["kind"], text: string) => {
    const last = ops[ops.length - 1];
    if (last && last.kind === kind) last.text += text;
    else ops.push({ kind, text });
  };

  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i]);
      i += 1;
      j += 1;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      push("remove", a[i]);
      i += 1;
    } else {
      push("add", b[j]);
      j += 1;
    }
  }
  while (i < a.length) push("remove", a[i++]);
  while (j < b.length) push("add", b[j++]);
  return ops;
}
