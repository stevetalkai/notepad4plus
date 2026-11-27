import { graphemeSegments } from 'unicode-segmenter/grapheme';

// Fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0:
// Sources/Core/Diff/TextDiffEngine.swift:64–193 (InlineTextDiff).
const MAX_COMPARED_CHARACTERS = 700;

function characters(text) {
  return Array.from(graphemeSegments(text), ({ segment }) => segment);
}

function append(segments, text, isChanged) {
  if (text === '') return;
  const previous = segments.at(-1);
  if (previous?.isChanged === isChanged) previous.text += text;
  else segments.push({ text, isChanged });
}

function lcsSegments(oldCharacters, newCharacters, oldKeys, newKeys) {
  const oldCount = oldCharacters.length, newCount = newCharacters.length;
  const width = newCount + 1;
  // At most 700 combined graphemes: LCS lengths fit in 16 bits.
  const lengths = new Uint16Array((oldCount + 1) * width);
  for (let oldIndex = oldCount - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = newCount - 1; newIndex >= 0; newIndex -= 1) {
      const index = oldIndex * width + newIndex;
      lengths[index] = oldKeys[oldIndex] === newKeys[newIndex]
        ? lengths[index + width + 1] + 1
        : Math.max(lengths[index + width], lengths[index + 1]);
    }
  }
  const oldSegments = [], newSegments = [];
  let oldIndex = 0, newIndex = 0;
  while (oldIndex < oldCount || newIndex < newCount) {
    if (oldIndex < oldCount && newIndex < newCount && oldKeys[oldIndex] === newKeys[newIndex]) {
      // Swift Character equality is canonical; retain each side's original bytes.
      append(oldSegments, oldCharacters[oldIndex], false);
      append(newSegments, newCharacters[newIndex], false);
      oldIndex += 1;
      newIndex += 1;
    } else if (newIndex < newCount && (oldIndex === oldCount
      || lengths[oldIndex * width + newIndex + 1] >= lengths[(oldIndex + 1) * width + newIndex])) {
      // The original chooses an insertion when both LCS continuations tie.
      append(newSegments, newCharacters[newIndex], true);
      newIndex += 1;
    } else {
      append(oldSegments, oldCharacters[oldIndex], true);
      oldIndex += 1;
    }
  }
  return { oldSegments, newSegments };
}

function prefixSuffixSegments(oldCharacters, newCharacters, oldKeys, newKeys) {
  let prefixCount = 0;
  while (prefixCount < oldKeys.length && prefixCount < newKeys.length
    && oldKeys[prefixCount] === newKeys[prefixCount]) prefixCount += 1;
  let suffixCount = 0;
  while (suffixCount < oldKeys.length - prefixCount && suffixCount < newKeys.length - prefixCount
    && oldKeys[oldKeys.length - suffixCount - 1] === newKeys[newKeys.length - suffixCount - 1]) suffixCount += 1;
  const segments = (items) => {
    const output = [];
    if (prefixCount > 0) output.push({ text: items.slice(0, prefixCount).join(''), isChanged: false });
    const changedEnd = items.length - suffixCount;
    if (prefixCount < changedEnd) output.push({ text: items.slice(prefixCount, changedEnd).join(''), isChanged: true });
    if (suffixCount > 0) output.push({ text: items.slice(changedEnd).join(''), isChanged: false });
    return output;
  };
  return { oldSegments: segments(oldCharacters), newSegments: segments(newCharacters) };
}

export function computeInlineDiff(oldText, newText) {
  if (oldText.normalize('NFC') === newText.normalize('NFC')) {
    // Main's whole-string equality returns oldText on both sides, including ''.
    return {
      oldSegments: [{ text: oldText, isChanged: false }],
      newSegments: [{ text: oldText, isChanged: false }],
    };
  }
  const oldCharacters = characters(oldText), newCharacters = characters(newText);
  const oldKeys = oldCharacters.map(text => text.normalize('NFC'));
  const newKeys = newCharacters.map(text => text.normalize('NFC'));
  return oldCharacters.length + newCharacters.length <= MAX_COMPARED_CHARACTERS
    ? lcsSegments(oldCharacters, newCharacters, oldKeys, newKeys)
    : prefixSuffixSegments(oldCharacters, newCharacters, oldKeys, newKeys);
}
