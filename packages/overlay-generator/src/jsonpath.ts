/**
 * Validates that an expression conforms to RFC 9535 JSONPath syntax (subset used in OpenAPI Overlays).
 */
export function validateRfc9535JsonPath(expr: string): {
  valid: boolean;
  reason?: string;
} {
  if (typeof expr !== 'string' || expr.length === 0) {
    return { valid: false, reason: 'JSONPath expression must be a non-empty string.' };
  }
  if (!expr.startsWith('$')) {
    return { valid: false, reason: 'RFC 9535 JSONPath must start with "$".' };
  }

  let i = 1;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i]!;

    if (ch === '.') {
      i++;
      if (i < len && expr[i] === '.') {
        // Recursive descent '..'
        i++;
        if (i >= len) {
          return { valid: false, reason: 'Unexpected trailing ".." in JSONPath.' };
        }
        if (expr[i] === '[') {
          continue;
        }
      }
      if (i >= len) {
        return { valid: false, reason: 'Unexpected trailing "." in JSONPath.' };
      }
      if (expr[i] === '*') {
        i++;
        continue;
      }
      const nameStart = i;
      while (
        i < len &&
        /[A-Za-z0-9_$\-\u0080-\uFFFF]/.test(expr[i]!)
      ) {
        i++;
      }
      if (i === nameStart) {
        return {
          valid: false,
          reason: `Invalid member name after "." at index ${i} in "${expr}".`,
        };
      }
      const firstChar = expr[nameStart]!;
      if (/^[0-9-]$/.test(firstChar)) {
        return {
          valid: false,
          reason: `Member name after "." cannot start with "${firstChar}" in "${expr}"; use bracket notation instead.`,
        };
      }
      continue;
    }

    if (ch === '[') {
      i++; // consume '['
      if (i >= len) {
        return { valid: false, reason: `Unclosed "[" in "${expr}".` };
      }
      // Consume comma-separated selectors inside [...]
      let selectorCount = 0;
      while (i < len) {
        while (i < len && /\s/.test(expr[i]!)) i++;
        if (i >= len) {
          return { valid: false, reason: `Unclosed "[" in "${expr}".` };
        }
        const sCh = expr[i]!;
        if (sCh === ']') {
          if (selectorCount === 0) {
            return { valid: false, reason: `Empty "[]" selector in "${expr}".` };
          }
          i++;
          break;
        }
        if (sCh === "'" || sCh === '"') {
          const quote = sCh;
          i++;
          let closed = false;
          while (i < len) {
            if (expr[i] === '\\') {
              i += 2;
              continue;
            }
            if (expr[i] === quote) {
              i++;
              closed = true;
              break;
            }
            i++;
          }
          if (!closed) {
            return { valid: false, reason: `Unterminated string literal in "${expr}".` };
          }
          selectorCount++;
        } else if (sCh === '*') {
          i++;
          selectorCount++;
        } else if (sCh === '?') {
          i++;
          while (i < len && /\s/.test(expr[i]!)) i++;
          // Filter expression up to ',' or ']' balancing parens/strings
          let depth = 0;
          let inStr: string | null = null;
          const filterStart = i;
          while (i < len) {
            const c = expr[i]!;
            if (inStr) {
              if (c === '\\') {
                i += 2;
                continue;
              }
              if (c === inStr) {
                inStr = null;
              }
              i++;
              continue;
            }
            if (c === "'" || c === '"') {
              inStr = c;
              i++;
              continue;
            }
            if (c === '(') depth++;
            else if (c === ')') {
              if (depth > 0) depth--;
              else break;
            } else if ((c === ']' || c === ',') && depth === 0) {
              break;
            }
            i++;
          }
          if (inStr || depth !== 0 || i === filterStart) {
            return { valid: false, reason: `Invalid filter expression in "${expr}".` };
          }
          selectorCount++;
        } else {
          // Index or slice: -?\d*(: -?\d* (: -?\d*)?)?
          const sliceMatch = /^-?\d*(?::-?\d*(?::-?\d*)?)?/.exec(expr.slice(i));
          if (!sliceMatch || sliceMatch[0].length === 0) {
            return {
              valid: false,
              reason: `Invalid selector at index ${i} in "${expr}".`,
            };
          }
          i += sliceMatch[0].length;
          selectorCount++;
        }

        while (i < len && /\s/.test(expr[i]!)) i++;
        if (i < len && expr[i] === ',') {
          i++;
          continue;
        }
        if (i < len && expr[i] === ']') {
          i++;
          break;
        }
        return {
          valid: false,
          reason: `Expected "," or "]" at index ${i} in "${expr}".`,
        };
      }
      continue;
    }

    return {
      valid: false,
      reason: `Unexpected character "${ch}" at index ${i} in "${expr}".`,
    };
  }

  return { valid: true };
}

/**
 * Splits a simple terminal property segment (`parent['key']` or `parent.key`) if present.
 * Returns null if the path ends with a wildcard, filter, slice, or is `$`.
 */
export function splitTerminalPropertyPath(
  jsonPath: string,
): { parentPath: string; key: string } | null {
  if (jsonPath === '$' || !jsonPath.startsWith('$')) {
    return null;
  }

  // Match trailing ['key'] or ["key"]
  const bracketMatch = /^(.*)\[(['"])((?:\\.|[^\\])*)\2\]$/.exec(jsonPath);
  if (bracketMatch && bracketMatch[1]) {
    const rawKey = bracketMatch[3] ?? '';
    const unescaped = rawKey.replace(/\\(.)/g, '$1');
    return {
      parentPath: bracketMatch[1],
      key: unescaped,
    };
  }

  // Match trailing .identifier (not ..identifier and not .*)
  const dotMatch = /^(.*)(?<!\.)\.([A-Za-z_$\u0080-\uFFFF][A-Za-z0-9_$\-\u0080-\uFFFF]*)$/.exec(
    jsonPath,
  );
  if (dotMatch && dotMatch[1] && dotMatch[2]) {
    return {
      parentPath: dotMatch[1],
      key: dotMatch[2],
    };
  }

  return null;
}

export function escapeSingleQuotedKey(key: string): string {
  return key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
