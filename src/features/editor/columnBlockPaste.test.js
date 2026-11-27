import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPasteEdits,
  columnBlockClipboardPayload,
} from "./columnBlockPaste.js";

function selection(lineNumber, startColumn, endColumn = startColumn) {
  return {
    startLineNumber: lineNumber,
    startColumn,
    endLineNumber: lineNumber,
    endColumn,
  };
}

function modelWithLines(lines) {
  return {
    getLineCount: () => lines.length,
    getLineMaxColumn: (lineNumber) => (lines[lineNumber - 1] ?? "").length + 1,
    getValueInRange: (range) => {
      if (range.startLineNumber !== range.endLineNumber) {
        return "";
      }
      const line = lines[range.startLineNumber - 1] ?? "";
      return line.slice(range.startColumn - 1, range.endColumn - 1);
    },
  };
}

test("builds clipboard metadata for consecutive same-column block selections", () => {
  const model = modelWithLines([
    "AAAA value4 ;",
    "BBBB value3 ;",
    "CCCC value2 ;",
  ]);

  assert.deepEqual(
    columnBlockClipboardPayload(
      [
        selection(1, 6, 12),
        selection(2, 6, 12),
        selection(3, 6, 12),
      ],
      model
    ),
    {
      text: "value4\nvalue3\nvalue2",
      columnBlockLineCount: 3,
    }
  );
});

test("does not mark arbitrary multi-selections as column blocks", () => {
  const model = modelWithLines(["AAAA value4 ;", "BBBB value3 ;", "CCCC value2 ;"]);

  assert.equal(
    columnBlockClipboardPayload(
      [
        selection(1, 6, 12),
        selection(3, 6, 12),
      ],
      model
    ),
    null
  );
  assert.equal(
    columnBlockClipboardPayload(
      [
        selection(1, 6, 12),
        selection(2, 7, 13),
        selection(3, 6, 12),
      ],
      model
    ),
    null
  );
});

test("pastes a copied column block from one cursor into following lines", () => {
  const model = modelWithLines([
    "q_VISU_BSK_OG_04_AUF    :=      (       DB_BSK_Haus_001.i_BSK_OG_04_AUF OR ;",
    "q_VISU_BSK_OG_03_AUF    :=      (       DB_BSK_Haus_001.i_BSK_OG_03_AUF OR ;",
    "q_VISU_BSK_OG_02_AUF    :=      (       DB_BSK_Haus_001.i_BSK_OG_02_AUF OR ;",
    "q_VISU_BSK_OG_01_AUF    :=      (       DB_BSK_Haus_001.i_BSK_OG_01_AUF OR ;",
    "q_VISU_BSK_OG_00_AUF    :=      (       DB_BSK_Haus_001.i_BSK_OG_00_AUF OR ;",
  ]);
  const text = [
    "Test_Hand_BSK_ZU_OG_004",
    "Test_Hand_BSK_ZU_OG_003",
    "Test_Hand_BSK_ZU_OG_002",
    "Test_Hand_BSK_ZU_OG_001",
    "Test_Hand_BSK_ZU_OG_000",
  ].join("\n");

  const edits = buildPasteEdits([selection(1, 77)], text, {
    columnBlockLineCount: 5,
    isColumnSelectionMode: true,
    model,
  });

  assert.deepEqual(
    edits.map((edit) => ({
      line: edit.range.startLineNumber,
      column: edit.range.startColumn,
      text: edit.text,
    })),
    [
      { line: 1, column: 77, text: "Test_Hand_BSK_ZU_OG_004" },
      { line: 2, column: 77, text: "Test_Hand_BSK_ZU_OG_003" },
      { line: 3, column: 77, text: "Test_Hand_BSK_ZU_OG_002" },
      { line: 4, column: 77, text: "Test_Hand_BSK_ZU_OG_001" },
      { line: 5, column: 77, text: "Test_Hand_BSK_ZU_OG_000" },
    ]
  );
  assert.equal(edits.some((edit) => edit.text.includes("\n")), false);
});

test("pastes a copied column block across matching target column selections", () => {
  const model = modelWithLines([
    "left ;",
    "left ;",
    "left ;",
  ]);
  const text = "one\ntwo\nthree";

  const edits = buildPasteEdits(
    [
      selection(1, 6),
      selection(2, 6),
      selection(3, 6),
    ],
    text,
    {
      columnBlockLineCount: 3,
      isColumnSelectionMode: true,
      model,
    }
  );

  assert.deepEqual(
    edits.map((edit) => ({
      line: edit.range.startLineNumber,
      column: edit.range.startColumn,
      text: edit.text,
    })),
    [
      { line: 1, column: 6, text: "one" },
      { line: 2, column: 6, text: "two" },
      { line: 3, column: 6, text: "three" },
    ]
  );
  assert.equal(edits.some((edit) => edit.text.includes("\n")), false);
});

test("pastes a copied column block across Alt-drag column cursors without column mode", () => {
  const model = modelWithLines([
    "left ;",
    "left ;",
    "left ;",
  ]);
  const text = "one\ntwo\nthree";

  const edits = buildPasteEdits(
    [
      selection(1, 6),
      selection(2, 6),
      selection(3, 6),
    ],
    text,
    {
      columnBlockLineCount: 3,
      isColumnSelectionMode: false,
      model,
    }
  );

  assert.deepEqual(
    edits.map((edit) => ({
      line: edit.range.startLineNumber,
      column: edit.range.startColumn,
      text: edit.text,
    })),
    [
      { line: 1, column: 6, text: "one" },
      { line: 2, column: 6, text: "two" },
      { line: 3, column: 6, text: "three" },
    ]
  );
  assert.equal(edits.some((edit) => edit.text.includes("\n")), false);
});

test("keeps copied column block as ordinary multiline paste outside column mode", () => {
  const model = modelWithLines(["alpha ;", "beta ;", "gamma ;"]);
  const text = "one\ntwo\nthree";

  const edits = buildPasteEdits([selection(1, 7)], text, {
    columnBlockLineCount: 3,
    isColumnSelectionMode: false,
    model,
  });

  assert.deepEqual(edits, [
    {
      range: selection(1, 7),
      text,
      forceMoveMarkers: true,
    },
  ]);
});

test("keeps ordinary single-cursor multiline paste unchanged without block metadata", () => {
  const model = modelWithLines(["alpha", "beta", "gamma"]);
  const text = "one\ntwo";

  const edits = buildPasteEdits([selection(1, 3)], text, { model });

  assert.deepEqual(edits, [
    {
      range: selection(1, 3),
      text,
      forceMoveMarkers: true,
    },
  ]);
});

test("column mode copies unequal line endings and pastes each line only once", () => {
  const lines = [
    "Split payment for booking engine",
    "Group booking in booking engine",
    "Split card for single payment",
  ];
  const model = modelWithLines(lines);
  const selections = lines.map((line, index) => selection(index + 1, 1, line.length + 1));
  const payload = columnBlockClipboardPayload(selections, model, { isColumnSelectionMode: true });
  assert.deepEqual(payload, { text: lines.join("\n"), columnBlockLineCount: 3 });
  const edits = buildPasteEdits([1, 2, 3].map((line) => selection(line, 5)), payload.text, {
    ...payload, model, isColumnSelectionMode: true,
  });
  assert.deepEqual(edits.map((edit) => edit.text), lines);
  assert.equal(edits.some((edit) => edit.text.includes("\n")), false);
});

test("column copy preserves clipped short lines, blank rows and trailing spaces", () => {
  const lines = ["abcdef  ", "a", "", "uvwxyz "];
  const model = modelWithLines(lines);
  const selections = [selection(1, 4, 9), selection(2, 2, 2), selection(3, 1, 1), selection(4, 4, 8)];
  const payload = columnBlockClipboardPayload(selections, model, { isColumnSelectionMode: true });
  assert.deepEqual(payload, { text: "def  \n\n\nxyz ", columnBlockLineCount: 4 });
  const edits = buildPasteEdits([1, 2, 3, 4].map((line) => selection(line, 1)), payload.text, {
    ...payload, model, isColumnSelectionMode: true,
  });
  assert.deepEqual(edits.map((edit) => edit.text), ["def  ", "", "", "xyz "]);
});

test("column copy preserves first and last blank rows but does not copy only cursors", () => {
  const model = modelWithLines(["", "middle", ""]);
  assert.deepEqual(columnBlockClipboardPayload(
    [selection(1, 1), selection(2, 1, 7), selection(3, 1)], model, { isColumnSelectionMode: true }
  ), { text: "\nmiddle\n", columnBlockLineCount: 3 });
  assert.equal(columnBlockClipboardPayload(
    [selection(1, 1), selection(2, 1), selection(3, 1)], model, { isColumnSelectionMode: true }
  ), null);
});

test("reversed column source and destination selections keep top-to-bottom order", () => {
  const model = modelWithLines(["AAAA", "BBBB", "CCCC"]);
  const payload = columnBlockClipboardPayload([3, 2, 1].map((line) => selection(line, 1, 5)), model);
  const edits = buildPasteEdits([3, 2, 1].map((line) => selection(line, 1)), payload.text, {
    ...payload, model, isColumnSelectionMode: true,
  });
  assert.deepEqual(edits.map((edit) => [edit.range.startLineNumber, edit.text]), [
    [1, "AAAA"], [2, "BBBB"], [3, "CCCC"],
  ]);
});

test("unequal arbitrary selections remain ordinary copy outside column mode", () => {
  const model = modelWithLines(["longer", "short", "tiny"]);
  const selections = [selection(1, 1, 7), selection(2, 1, 6), selection(3, 1, 5)];
  assert.equal(columnBlockClipboardPayload(selections, model), null);
  const text = "longer\nshort\ntiny";
  const edits = buildPasteEdits([selection(1, 2), selection(3, 4)], text, { model });
  assert.deepEqual(edits.map((edit) => edit.text), [text, text]);
});

test("column mode still rejects nonconsecutive or independently sized selections", () => {
  const model = modelWithLines(["long enough", "long enough", "long enough"]);
  const context = { isColumnSelectionMode: true };
  assert.equal(columnBlockClipboardPayload([selection(1, 1, 5), selection(3, 1, 5)], model, context), null);
  assert.equal(columnBlockClipboardPayload([selection(1, 1, 5), selection(2, 1, 4)], model, context), null);
  assert.equal(columnBlockClipboardPayload([selection(1, 1, 5), selection(2, 2, 5)], model, context), null);
  assert.equal(columnBlockClipboardPayload([
    { startLineNumber: 1, endLineNumber: 3, startColumn: 1, endColumn: 5 },
  ], model, context), null);
});

test("plain clipboard lines distribute across matching column cursors without copy metadata", () => {
  const model = modelWithLines(["aaaa", "bbbb", "cccc"]);
  const text = "Split payment for booking engine\nGroup booking in booking engine\nSplit card for single payment";
  for (const selections of [
    [selection(1, 2), selection(2, 2), selection(3, 2)],
    [selection(3, 2, 3), selection(2, 2, 3), selection(1, 2, 3)],
  ]) {
    const edits = buildPasteEdits(selections, text, {
      model, isColumnSelectionMode: true, isClipboardPaste: true,
    });
    assert.deepEqual(edits.map((edit) => edit.text), text.split("\n"));
    assert.deepEqual(edits.map((edit) => edit.range.startLineNumber), [1, 2, 3]);
  }
});

test("clipboard inference preserves empty rows and accepts a final copied newline", () => {
  const model = modelWithLines(["aaaa", "bbbb", "cccc"]);
  const selections = [1, 2, 3].map((line) => selection(line, 2));
  for (const [text, expected] of [
    ["one  \r\n\r\nthree", ["one  ", "", "three"]],
    ["one\ntwo\nthree\n", ["one", "two", "three"]],
    ["one\ntwo\n", ["one", "two", ""]],
  ]) {
    assert.deepEqual(buildPasteEdits(selections, text, {
      model, isColumnSelectionMode: true, isClipboardPaste: true,
    }).map((edit) => edit.text), expected);
  }
});

test("clipboard inference does not change snippets, ordinary mode, unmatched counts or arbitrary cursors", () => {
  const model = modelWithLines(["aaaa", "bbbb", "cccc", "dddd"]);
  const text = "one\ntwo\nthree";
  const columns = [1, 2, 3].map((line) => selection(line, 2));
  for (const [selections, context] of [
    [columns, { isColumnSelectionMode: true }], // Snippet or programmatic insertion.
    [columns, { isClipboardPaste: true }], // Ordinary multi-cursor paste.
    [[selection(1, 2)], { isColumnSelectionMode: true, isClipboardPaste: true }],
    [[selection(1, 2), selection(2, 2)], { isColumnSelectionMode: true, isClipboardPaste: true }],
    [[selection(1, 2), selection(2, 3), selection(3, 2)], { isColumnSelectionMode: true, isClipboardPaste: true }],
    [[selection(1, 2), selection(3, 2), selection(4, 2)], { isColumnSelectionMode: true, isClipboardPaste: true }],
  ]) {
    assert.deepEqual(buildPasteEdits(selections, text, { model, ...context }).map((edit) => edit.text),
      selections.map(() => text));
  }
});
