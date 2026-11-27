// Derived from Swift stdlib stdlib/public/core/Diffing.swift:
// LinearMyers, EditGraphRect, and _linearSpaceMyers, provided in the R07 audit.
// https://github.com/swiftlang/swift/blob/main/stdlib/public/core/Diffing.swift
// Copyright (c) 2015 - 2019 Apple Inc. and the Swift project authors.
// Licensed under Apache License v2.0 with Runtime Library Exception.
// License: https://swift.org/LICENSE.txt
// Authors: https://swift.org/CONTRIBUTORS.txt
// Preserve the standard library's traversal and ties: they decide which repeated
// line is kept. Only two linear-size search vectors and an iterative box stack
// are retained; there is no per-depth trace or approximate fallback.

function shrink(box, old, updated) {
  let { left, top, right, bottom } = box;
  while (left < right && top < bottom && old[left] === updated[top]) { left++; top++; }
  while (right > left && bottom > top && old[right - 1] === updated[bottom - 1]) { right--; bottom--; }
  return { left, top, right, bottom };
}

class LinearMyers {
  constructor(size, old, updated) {
    this.old = old; this.updated = updated;
    this.offset = size; this.backwardOffset = size * 3 + 1;
    this.vectors = new Float64Array((size * 2 + 1) * 2);
  }
  forward(k) { return this.vectors[this.offset + k]; }
  backward(k) { return this.vectors[this.backwardOffset + k]; }
  setForward(k, value) { this.vectors[this.offset + k] = value; }
  setBackward(k, value) { this.vectors[this.backwardOffset + k] = value; }

  forwardSearch(box, depth, delta, odd) {
    for (let k = depth; k >= -depth; k -= 2) {
      let right, bottom, left, top, insertion, editIndex;
      if (k === -depth || k !== depth && this.forward(k - 1) < this.forward(k + 1)) {
        right = this.forward(k + 1); left = right;
        bottom = box.top + (right - box.left) - k;
        insertion = true; editIndex = bottom - 1;
      } else {
        left = this.forward(k - 1); right = left + 1;
        bottom = box.top + (right - box.left) - k;
        insertion = false; editIndex = left;
      }
      top = depth === 0 || right !== left ? bottom : bottom - 1;
      while (right < box.right && bottom < box.bottom && this.old[right] === this.updated[bottom]) { right++; bottom++; }
      this.setForward(k, right);
      if (!odd) continue;
      const c = k - delta;
      if (c >= -(depth - 1) && c <= depth - 1 && bottom >= this.backward(c)) {
        return { edit: { insertion, offset: editIndex }, snake: { left, top, right, bottom } };
      }
    }
    return null;
  }

  backwardSearch(box, depth, delta, odd) {
    for (let c = depth; c >= -depth; c -= 2) {
      const k = c + delta;
      let left, top, right, bottom, insertion, editIndex;
      if (c === -depth || c !== depth && this.backward(c - 1) > this.backward(c + 1)) {
        top = this.backward(c + 1); bottom = top;
        left = box.left + (top - box.top) + k;
        insertion = false; editIndex = left;
      } else {
        bottom = this.backward(c - 1); top = bottom - 1;
        left = box.left + (top - box.top) + k;
        insertion = true; editIndex = top;
      }
      right = depth === 0 || top !== bottom ? left : left + 1;
      while (left > box.left && top > box.top && this.old[left - 1] === this.updated[top - 1]) { left--; top--; }
      this.setBackward(c, top);
      if (odd) continue;
      if (k >= -depth && k <= depth && left <= this.forward(k)) {
        return { edit: { insertion, offset: editIndex }, snake: { left, top, right, bottom } };
      }
    }
    return null;
  }

  middleSnake(box) {
    const width = box.right - box.left, height = box.bottom - box.top, size = width + height;
    if (size <= 1) {
      return { edit: size === 0 ? null : { insertion: width !== 1, offset: width === 1 ? box.left : box.top }, snake: null };
    }
    const delta = width - height, odd = delta % 2 !== 0;
    this.setForward(1, box.left); this.setBackward(1, box.bottom);
    const maxDepth = Math.floor((size + 1) / 2);
    for (let depth = 0; depth <= maxDepth; depth++) {
      if (odd) {
        const found = this.forwardSearch(box, depth, delta, odd);
        if (found) return found;
        this.backwardSearch(box, depth, delta, odd);
      } else {
        this.forwardSearch(box, depth, delta, odd);
        const found = this.backwardSearch(box, depth, delta, odd);
        if (found) return found;
      }
    }
    throw new Error('Swift Myers search could not find its middle snake');
  }

  differences(initial) {
    const removals = [], insertions = [], stack = [];
    let current = initial;
    while (true) {
      const { edit, snake } = this.middleSnake(current);
      if (edit) (edit.insertion ? insertions : removals).push(edit.offset);
      if (!snake) {
        if (!stack.length) return { removals, insertions };
        current = stack.pop(); continue;
      }
      const head = shrink({ left: current.left, top: current.top, right: snake.left, bottom: snake.top }, this.old, this.updated);
      const tail = shrink({ left: snake.right, top: snake.bottom, right: current.right, bottom: current.bottom }, this.old, this.updated);
      current = head; stack.push(tail);
    }
  }
}

// Arrays contain comparison keys. Callers keep their unnormalized original
// strings separately so canonical equivalence never rewrites displayed text.
export function linearSpaceMyers(old, updated) {
  const box = shrink({ left: 0, top: 0, right: old.length, bottom: updated.length }, old, updated);
  const size = box.right - box.left + box.bottom - box.top;
  return new LinearMyers(size, old, updated).differences(box);
}
