import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatDiff } from "../src/core/diff.js";

describe("formatDiff", () => {
  it("renders text changes with sequence labels", () => {
    const output = formatDiff({
      path: "note.txt",
      fromSeq: 1,
      toSeq: 2,
      fromHash: "old",
      toHash: "new",
      from: Buffer.from("one\ntwo\n"),
      to: Buffer.from("one\nthree\n")
    });

    assert.match(output, /--- note\.txt@1/);
    assert.match(output, /\+\+\+ note\.txt@2/);
    assert.match(output, /-two/);
    assert.match(output, /\+three/);
  });

  it("renders create and delete as text additions/removals", () => {
    const created = formatDiff({
      path: "note.txt",
      fromSeq: 0,
      toSeq: 1,
      fromHash: null,
      toHash: "new",
      from: null,
      to: Buffer.from("one\n")
    });
    const deleted = formatDiff({
      path: "note.txt",
      fromSeq: 1,
      toSeq: 2,
      fromHash: "new",
      toHash: null,
      from: Buffer.from("one\n"),
      to: null
    });

    assert.match(created, /\+one/);
    assert.match(deleted, /-one/);
  });

  it("uses binary metadata when bytes are not text", () => {
    const output = formatDiff({
      path: "image.bin",
      fromSeq: 1,
      toSeq: 2,
      fromHash: "old",
      toHash: "new",
      from: Buffer.from([0, 1]),
      to: Buffer.from([0, 2])
    });

    assert.match(output, /binary change: image\.bin/);
    assert.match(output, /old/);
    assert.match(output, /new/);
  });

  it("reports identical bytes without a fake event diff", () => {
    const output = formatDiff({
      path: "note.txt",
      fromSeq: 1,
      toSeq: 2,
      fromHash: "same",
      toHash: "same",
      from: Buffer.from("same"),
      to: Buffer.from("same")
    });

    assert.equal(output, "no changes\n");
  });
});
