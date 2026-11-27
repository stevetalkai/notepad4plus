// Both scanners are pure: tokenization never evaluates build scripts or opens includes.
export class BuildLanguageState {
  constructor(value) { this.value = value; }
  clone() { return new BuildLanguageState(JSON.parse(JSON.stringify(this.value))); }
  equals(other) {
    return other instanceof BuildLanguageState && JSON.stringify(this.value) === JSON.stringify(other.value);
  }
}

export function lineTokens(spans, length) {
  const events = [];
  spans.forEach(([start, end, scopes], id) => {
    if (end <= start) return;
    events.push({ offset: start, id, scopes }, { offset: Math.min(end, length), id });
  });
  events.sort((a, b) => a.offset - b.offset);
  const active = new Map();
  const tokens = [{ startIndex: 0, scopes: "" }];
  for (let i = 0; i < events.length;) {
    const offset = events[i].offset;
    while (i < events.length && events[i].offset === offset) {
      const event = events[i++];
      if (event.scopes === undefined) active.delete(event.id);
      else active.set(event.id, event.scopes);
    }
    if (offset >= length) break;
    let latest = -1;
    let scopes = "";
    for (const [id, scope] of active) {
      if (id > latest) { latest = id; scopes = scope; }
    }
    if (tokens.at(-1).startIndex === offset) tokens.at(-1).scopes = scopes;
    else if (tokens.at(-1).scopes !== scopes) tokens.push({ startIndex: offset, scopes });
  }
  return tokens;
}

export function collectBuildDeclarations(model, scanLine, initialState, limit = 500, cancellation) {
  let state = initialState();
  const declarations = [];
  for (let line = 1; line <= model.getLineCount(); line++) {
    if (cancellation?.isCancellationRequested) return [];
    const result = scanLine(model.getLineContent(line), state, line);
    state = result.state;
    declarations.push(...result.declarations);
    if (declarations.length >= limit) break;
  }
  return declarations.slice(0, limit);
}
