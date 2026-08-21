import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { absolutePath, normalizeRelativePath } from "../src/core/paths.js";

describe("workspace paths", () => {
  it("normalizes portable separators without changing workspace identity", () => {
    assert.equal(normalizeRelativePath("folder\\note.txt"), "folder/note.txt");
    assert.equal(normalizeRelativePath("folder//note.txt"), "folder/note.txt");
    assert.equal(absolutePath("/tmp/workspace", "folder/note.txt"), "/tmp/workspace/folder/note.txt");
  });

  it("rejects traversal and absolute paths", () => {
    for (const candidate of ["../outside.txt", "folder/../../outside.txt", "/tmp/outside.txt", "C:/outside.txt"]) {
      assert.throws(() => normalizeRelativePath(candidate), /escapes workspace/);
    }
  });
});
