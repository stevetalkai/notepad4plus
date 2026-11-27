import { initialCMakeState, scanCMakeLine } from "./cmakeScanner.js";

const BLOCKS = { if: "endif", foreach: "endforeach", while: "endwhile", function: "endfunction", macro: "endmacro", block: "endblock" };
const OPENERS = new Map(Object.entries(BLOCKS).map(([open, close]) => [close, open]));

function lastIndexOfName(stack, name) {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].name === name) return i;
  return -1;
}

// Scanner-based so commands inside bracket comments, quoted text and any letter case are handled.
// Providing ranges replaces Monaco's indentation folding, so multi-line calls and bracket comments are added too.
export function cmakeFoldingRanges(model, cancellation) {
  const stack = [];
  const blocks = [];
  const others = [];
  let state = initialCMakeState();
  for (let line = 1; line <= model.getLineCount(); line++) {
    if (cancellation?.isCancellationRequested) return [];
    const result = scanCMakeLine(model.getLineContent(line), state, line);
    state = result.state;
    others.push(...result.calls, ...result.comments);
    for (const command of result.commands) {
      if (BLOCKS[command.name]) { stack.push(command); continue; }
      const opener = OPENERS.get(command.name);
      if (!opener) continue;
      const index = lastIndexOfName(stack, opener);
      if (index < 0) continue;
      const [start] = stack.splice(index);
      if (command.line > start.line) blocks.push({ start: start.line, end: command.line });
    }
  }
  // One range per start line; a block (if…endif) wins over the call that opens it.
  const taken = new Set(blocks.map(range => range.start));
  const extra = others.filter(range => range.end > range.start && !taken.has(range.start) && taken.add(range.start));
  return [...blocks, ...extra.map(({ start, end }) => ({ start, end }))];
}
