/**
 * Copyright (c) 2026 Google LLC
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

interface LiteralToken {
  readonly type: "literal";
  readonly value: string;
}
interface ParamToken {
  readonly type: "param";
  readonly name: string;
  readonly prefix: string;
  readonly delimiter: string;
  readonly optional: boolean;
  readonly repeat: boolean;
  readonly partial: boolean;
}
interface WildcardToken {
  readonly type: "wildcard";
  readonly name: string;
  readonly prefix: string;
}
type PathToken = LiteralToken | ParamToken | WildcardToken;

type Op =
  | { readonly kind: "literal"; readonly value: string; readonly lower: string }
  | { readonly kind: "charNot"; readonly excluded: string }
  | { readonly kind: "anyChar" }
  | { readonly kind: "saveStart"; readonly slot: number }
  | { readonly kind: "saveEnd"; readonly slot: number }
  | { readonly kind: "split"; readonly first: number; readonly second: number }
  | { readonly kind: "jump"; readonly target: number }
  | { readonly kind: "end" };

/**
 * Parameter map extracted from a matched path or passed to a destination template.
 */
export type PathParams = Record<string, string | string[] | undefined>;

/**
 * Function that matches a URL pathname against a compiled redirect source pattern.
 */
export type PathMatcher = (
  pathname: string,
) => Record<string, string | undefined> | undefined;

/**
 * Function that interpolates captured parameters into a redirect destination template.
 */
export type PathCompiler = (params?: PathParams) => string;

const FRAME_TRY = 0;
const FRAME_UNDO_START = 1;
const FRAME_UNDO_END = 2;

const WORD_CHAR = /^[A-Za-z0-9_]$/;

/**
 * Finds the start and end indices of an explicit numeric port in an HTTP(S)
 * URL authority (e.g. `:8080` in `https://example.com:8080/:path`) so it is
 * preserved as literal text rather than parsed as a numbered parameter.
 * @param str The template string to inspect.
 * @returns The `[start, end)` range of the port, or `undefined` if none.
 */
function findUrlPortSpan(str: string): [number, number] | undefined {
  const authorityMatch = /^https?:\/\/[^/?#]+/i.exec(str);
  if (!authorityMatch) {
    return undefined;
  }
  const authority = authorityMatch[0];
  const portMatch = /:\d+$/.exec(authority);
  if (!portMatch) {
    return undefined;
  }
  return [portMatch.index, authority.length];
}

/**
 * Parses a redirect source or destination pattern into literal, parameter, and
 * optional bare-wildcard tokens.
 * @param str The pattern string.
 * @param allowWildcard Whether bare `*` characters act as unnamed wildcards.
 * @param preserveUrlPort Whether to keep numeric ports in `http(s)://host:port` literal.
 * @returns Ordered list of parsed tokens.
 */
function parsePathTokens(
  str: string,
  allowWildcard: false,
  preserveUrlPort: boolean,
): (LiteralToken | ParamToken)[];
function parsePathTokens(
  str: string,
  allowWildcard: boolean,
  preserveUrlPort: boolean,
): PathToken[];
function parsePathTokens(
  str: string,
  allowWildcard: boolean,
  preserveUrlPort: boolean,
): PathToken[] {
  const tokens: PathToken[] = [];
  const portSpan = preserveUrlPort ? findUrlPortSpan(str) : undefined;
  let literal = "";
  let unnamedKey = 0;
  let i = 0;

  const flushLiteral = (): void => {
    if (literal.length > 0) {
      tokens.push({ type: "literal", value: literal });
      literal = "";
    }
  };

  while (i < str.length) {
    const ch = str[i];

    // Escaped character: treat the following character as a literal.
    if (ch === "\\" && i + 1 < str.length) {
      literal += str[i + 1];
      i += 2;
      continue;
    }

    // Keep explicit numeric URL ports (e.g. https://example.com:8080) literal.
    if (portSpan?.[0] === i) {
      literal += str.slice(portSpan[0], portSpan[1]);
      i = portSpan[1];
      continue;
    }

    // Optional `/` or `.` prefix immediately before `:name` or `*`.
    let prefix = "";
    let tokenStart = i;
    if ((ch === "/" || ch === ".") && i + 1 < str.length) {
      const next = str[i + 1];
      const isParamAfterPrefix =
        next === ":" &&
        portSpan?.[0] !== i + 1 &&
        i + 2 < str.length &&
        WORD_CHAR.test(str[i + 2]);
      const isWildcardAfterPrefix = allowWildcard && next === "*";

      if (isParamAfterPrefix || isWildcardAfterPrefix) {
        prefix = ch;
        tokenStart = i + 1;
      }
    }

    // Named parameter: `:name`, `:name?`, `:name*`, `:name+`.
    if (
      str[tokenStart] === ":" &&
      portSpan?.[0] !== tokenStart &&
      tokenStart + 1 < str.length &&
      WORD_CHAR.test(str[tokenStart + 1])
    ) {
      let nameEnd = tokenStart + 1;
      while (nameEnd < str.length && WORD_CHAR.test(str[nameEnd])) {
        nameEnd += 1;
      }
      const name = str.slice(tokenStart + 1, nameEnd);
      let nextIdx = nameEnd;
      let modifier = "";
      if (
        nextIdx < str.length &&
        (str[nextIdx] === "?" || str[nextIdx] === "*" || str[nextIdx] === "+")
      ) {
        modifier = str[nextIdx];
        nextIdx += 1;
      }

      const nextChar = nextIdx < str.length ? str[nextIdx] : undefined;
      const partial =
        prefix.length > 0 && nextChar !== undefined && nextChar !== prefix;

      flushLiteral();
      tokens.push({
        type: "param",
        name,
        prefix,
        delimiter: prefix || "/",
        optional: modifier === "?" || modifier === "*",
        repeat: modifier === "+" || modifier === "*",
        partial,
      });
      i = nextIdx;
      continue;
    }

    // Unnamed bare wildcard `*` in source patterns.
    if (allowWildcard && str[tokenStart] === "*") {
      flushLiteral();
      tokens.push({
        type: "wildcard",
        name: String(unnamedKey++),
        prefix,
      });
      i = tokenStart + 1;
      continue;
    }

    literal += ch;
    i += 1;
  }

  flushLiteral();
  return tokens;
}

/**
 * Emits NFA instructions matching a single non-empty segment without `delimiter`
 * (`[^delimiter]+?`).
 * @param ops Instruction buffer to append to.
 * @param delimiter Delimiter character excluded from the segment.
 */
function emitSegmentOps(ops: Op[], delimiter: string): void {
  ops.push({ kind: "charNot", excluded: delimiter });
  const morePc = ops.length;
  // Non-greedy `+?`: try finishing the segment before extending it.
  ops.push({ kind: "split", first: morePc + 3, second: morePc + 1 });
  ops.push({ kind: "charNot", excluded: delimiter });
  ops.push({ kind: "jump", target: morePc });
}

/**
 * Emits NFA instructions matching a parameter's inner value (single segment, or
 * repeated segments separated by `delimiter`).
 * @param ops Instruction buffer to append to.
 * @param delimiter Delimiter character separating repeated segments.
 * @param repeat Whether multiple delimiter-separated segments are matched.
 */
function emitParamValueOps(
  ops: Op[],
  delimiter: string,
  repeat: boolean,
): void {
  emitSegmentOps(ops, delimiter);
  if (!repeat) {
    return;
  }

  const repLoopPc = ops.length;
  const repSplitIdx = ops.length;
  // Greedy `*`: try matching another `delimiter + segment` before finishing.
  ops.push({ kind: "split", first: repLoopPc + 1, second: 0 });
  ops.push({ kind: "literal", value: delimiter, lower: delimiter });
  emitSegmentOps(ops, delimiter);
  ops.push({ kind: "jump", target: repLoopPc });
  ops[repSplitIdx] = {
    kind: "split",
    first: repLoopPc + 1,
    second: ops.length,
  };
}

/**
 * Compiles a redirect source pattern into a linear-time NFA matcher.
 *
 * Supports named segments (`:name`), optional segments (`:name?`), zero-or-more
 * splats (`:name*`), one-or-more repeats (`:name+`), and bare wildcards (`*`).
 * Matching is case-insensitive on literals, allows an optional trailing `/`,
 * and runs in guaranteed O(ops * pathname.length) worst-case time without
 * catastrophic regex backtracking.
 * @param pattern Redirect `source` / `glob` pattern.
 * @returns A matcher returning captured parameter values, or `undefined` on no match.
 */
export function createPathMatcher(pattern: string): PathMatcher {
  const tokens = parsePathTokens(pattern, true, false);

  // Non-strict trailing slash normalization: if the pattern ends with a literal
  // `/`, trim it so the final `end` op uniformly permits 0 or 1 trailing `/`.
  const last = tokens[tokens.length - 1];
  if (last?.type === "literal" && last.value.endsWith("/")) {
    const trimmed = last.value.slice(0, -1);
    if (trimmed.length > 0) {
      tokens[tokens.length - 1] = { type: "literal", value: trimmed };
    } else {
      tokens.pop();
    }
  }

  const ops: Op[] = [];
  const keyNames: string[] = [];

  for (const token of tokens) {
    if (token.type === "literal") {
      ops.push({
        kind: "literal",
        value: token.value,
        lower: token.value.toLowerCase(),
      });
      continue;
    }

    const slot = keyNames.length;
    keyNames.push(token.name);

    if (token.type === "wildcard") {
      if (token.prefix.length > 0) {
        ops.push({
          kind: "literal",
          value: token.prefix,
          lower: token.prefix,
        });
      }
      ops.push({ kind: "saveStart", slot });
      const loopPc = ops.length;
      // Greedy `.*`: consume another char before finishing.
      ops.push({ kind: "split", first: loopPc + 1, second: loopPc + 3 });
      ops.push({ kind: "anyChar" });
      ops.push({ kind: "jump", target: loopPc });
      ops.push({ kind: "saveEnd", slot });
      continue;
    }

    if (token.optional) {
      if (token.partial) {
        ops.push({
          kind: "literal",
          value: token.prefix,
          lower: token.prefix,
        });
      }

      const splitIdx = ops.length;
      ops.push({ kind: "split", first: splitIdx + 1, second: 0 });

      if (!token.partial && token.prefix.length > 0) {
        ops.push({
          kind: "literal",
          value: token.prefix,
          lower: token.prefix,
        });
      }
      ops.push({ kind: "saveStart", slot });
      emitParamValueOps(ops, token.delimiter, token.repeat);
      ops.push({ kind: "saveEnd", slot });

      ops[splitIdx] = {
        kind: "split",
        first: splitIdx + 1,
        second: ops.length,
      };
      continue;
    }

    if (token.prefix.length > 0) {
      ops.push({
        kind: "literal",
        value: token.prefix,
        lower: token.prefix,
      });
    }
    ops.push({ kind: "saveStart", slot });
    emitParamValueOps(ops, token.delimiter, token.repeat);
    ops.push({ kind: "saveEnd", slot });
  }

  ops.push({ kind: "end" });

  return function matchPath(
    pathname: string,
  ): Record<string, string | undefined> | undefined {
    const len = pathname.length;
    const stride = len + 1;
    const numStates = ops.length * stride;
    const visited = new Uint8Array((numStates + 7) >>> 3);

    const starts = new Int32Array(keyNames.length).fill(-1);
    const ends = new Int32Array(keyNames.length).fill(-1);

    // Flat stack storing triples: [frameKind, argA, argB].
    const stack: number[] = [FRAME_TRY, 0, 0];

    while (stack.length > 0) {
      const argB = stack.pop()!;
      const argA = stack.pop()!;
      const frameKind = stack.pop()!;

      if (frameKind === FRAME_UNDO_START) {
        starts[argA] = argB;
        continue;
      }
      if (frameKind === FRAME_UNDO_END) {
        ends[argA] = argB;
        continue;
      }

      let pc = argA;
      let pos = argB;

      for (;;) {
        const stateIdx = pc * stride + pos;
        const byteIdx = stateIdx >>> 3;
        const bitMask = 1 << (stateIdx & 7);
        if ((visited[byteIdx] & bitMask) !== 0) {
          break;
        }
        visited[byteIdx] |= bitMask;

        const op = ops[pc];
        if (op.kind === "end") {
          if (pos === len || (pos === len - 1 && pathname[pos] === "/")) {
            const params = Object.create(null) as Record<
              string,
              string | undefined
            >;
            for (let i = 0; i < keyNames.length; i++) {
              const start = starts[i];
              const end = ends[i];
              params[keyNames[i]] =
                start >= 0 && end >= start
                  ? pathname.slice(start, end)
                  : undefined;
            }
            return params;
          }
          break;
        }

        if (op.kind === "literal") {
          const endPos = pos + op.value.length;
          if (
            endPos > len ||
            pathname.slice(pos, endPos).toLowerCase() !== op.lower
          ) {
            break;
          }
          pc += 1;
          pos = endPos;
          continue;
        }

        if (op.kind === "charNot") {
          if (pos >= len || pathname[pos] === op.excluded) {
            break;
          }
          pc += 1;
          pos += 1;
          continue;
        }

        if (op.kind === "anyChar") {
          if (pos >= len) {
            break;
          }
          pc += 1;
          pos += 1;
          continue;
        }

        if (op.kind === "saveStart") {
          stack.push(FRAME_UNDO_START, op.slot, starts[op.slot]);
          starts[op.slot] = pos;
          pc += 1;
          continue;
        }

        if (op.kind === "saveEnd") {
          stack.push(FRAME_UNDO_END, op.slot, ends[op.slot]);
          ends[op.slot] = pos;
          pc += 1;
          continue;
        }

        if (op.kind === "jump") {
          pc = op.target;
          continue;
        }

        // Split: push fallback first so `first` is explored before `second`.
        stack.push(FRAME_TRY, op.second, pos);
        pc = op.first;
      }
    }

    return undefined;
  };
}

/**
 * Compiles a redirect destination template into a function that substitutes
 * captured parameters (`:name`, `:1`, `:name?`, `:name*`, `:name+`).
 * @param template Redirect `destination` template string.
 * @returns A function that produces the interpolated destination string.
 */
export function createPathCompiler(template: string): PathCompiler {
  const tokens = parsePathTokens(template, false, true);

  return function compilePath(params: PathParams = {}): string {
    let result = "";

    for (const token of tokens) {
      if (token.type === "literal") {
        result += token.value;
        continue;
      }

      const value = Object.prototype.hasOwnProperty.call(params, token.name)
        ? params[token.name]
        : undefined;

      if (value === undefined) {
        if (token.optional) {
          if (token.partial) {
            result += token.prefix;
          }
          continue;
        }
        throw new TypeError(`Expected "${token.name}" to be defined`);
      }

      if (Array.isArray(value)) {
        if (!token.repeat) {
          throw new TypeError(`Expected "${token.name}" to not repeat`);
        }
        if (value.length === 0) {
          if (token.optional) {
            if (token.partial) {
              result += token.prefix;
            }
            continue;
          }
          throw new TypeError(`Expected "${token.name}" to not be empty`);
        }
        for (const segment of value) {
          if (segment.length === 0 || segment.includes(token.delimiter)) {
            throw new TypeError(
              `Expected all "${token.name}" segments to be non-empty and exclude "${token.delimiter}"`,
            );
          }
        }
        result += token.prefix + value.join(token.delimiter);
        continue;
      }

      if (value.length === 0) {
        throw new TypeError(`Expected "${token.name}" to be non-empty`);
      }
      if (
        token.delimiter !== "/" &&
        !token.repeat &&
        value.includes(token.delimiter)
      ) {
        throw new TypeError(
          `Expected "${token.name}" to exclude "${token.delimiter}"`,
        );
      }

      result += token.prefix + value;
    }

    return result;
  };
}
