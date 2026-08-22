const MAX_DIFF_LINES = 5_000;

export interface DiffInput {
  path: string;
  fromSeq: number;
  toSeq: number;
  fromHash: string | null;
  toHash: string | null;
  from: Buffer | null;
  to: Buffer | null;
}

type DiffLine = {
  kind: " " | "+" | "-";
  text: string;
};

function decodeText(content: Buffer): string | null {
  if (content.includes(0)) {
    return null;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    return null;
  }
}

function splitLines(content: string): string[] {
  if (content.length === 0) {
    return [];
  }
  const lines = content.split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}

function lineEdits(before: string[], after: string[]): DiffLine[] {
  const table = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
  for (let beforeIndex = before.length - 1; beforeIndex >= 0; beforeIndex -= 1) {
    for (let afterIndex = after.length - 1; afterIndex >= 0; afterIndex -= 1) {
      table[beforeIndex]![afterIndex] = before[beforeIndex] === after[afterIndex]
        ? table[beforeIndex + 1]![afterIndex + 1]! + 1
        : Math.max(table[beforeIndex + 1]![afterIndex]!, table[beforeIndex]![afterIndex + 1]!);
    }
  }

  const edits: DiffLine[] = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  while (beforeIndex < before.length || afterIndex < after.length) {
    if (beforeIndex < before.length && afterIndex < after.length && before[beforeIndex] === after[afterIndex]) {
      edits.push({ kind: " ", text: before[beforeIndex]! });
      beforeIndex += 1;
      afterIndex += 1;
    } else if (beforeIndex < before.length && (afterIndex === after.length || table[beforeIndex + 1]![afterIndex]! >= table[beforeIndex]![afterIndex + 1]!)) {
      edits.push({ kind: "-", text: before[beforeIndex]! });
      beforeIndex += 1;
    } else {
      edits.push({ kind: "+", text: after[afterIndex]! });
      afterIndex += 1;
    }
  }
  return edits;
}

function bytesLabel(content: Buffer | null, hash: string | null): string {
  return `${content?.byteLength ?? 0} bytes${hash === null ? "" : `, ${hash}`}`;
}

export function formatDiff(input: DiffInput): string {
  if (input.from !== null && input.to !== null && input.from.equals(input.to)) {
    return "no changes\n";
  }

  const beforeText = input.from === null ? "" : decodeText(input.from);
  const afterText = input.to === null ? "" : decodeText(input.to);
  if (beforeText === null || afterText === null) {
    return [
      `binary change: ${input.path}`,
      `from ${bytesLabel(input.from, input.fromHash)} at sequence ${input.fromSeq}`,
      `to   ${bytesLabel(input.to, input.toHash)} at sequence ${input.toSeq}`,
      ""
    ].join("\n");
  }

  const beforeLines = splitLines(beforeText);
  const afterLines = splitLines(afterText);
  if (beforeLines.length > MAX_DIFF_LINES || afterLines.length > MAX_DIFF_LINES) {
    return [
      `text change too large to render: ${input.path}`,
      `from ${bytesLabel(input.from, input.fromHash)} at sequence ${input.fromSeq}`,
      `to   ${bytesLabel(input.to, input.toHash)} at sequence ${input.toSeq}`,
      ""
    ].join("\n");
  }

  const edits = lineEdits(beforeLines, afterLines);
  if (edits.length === 0) {
    return [
      `text encoding or line-ending change: ${input.path}`,
      `from sequence ${input.fromSeq}`,
      `to   sequence ${input.toSeq}`,
      ""
    ].join("\n");
  }

  return [
    `--- ${input.path}@${input.fromSeq}`,
    `+++ ${input.path}@${input.toSeq}`,
    ...edits.map((edit) => `${edit.kind}${edit.text}`),
    ""
  ].join("\n");
}
