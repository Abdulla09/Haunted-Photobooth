const HEADER_LINE = /^\s*(#version\b|precision\s)/;
const SKIPPABLE_LINE = /^\s*(\/\/.*)?$/;

/**
 * Inserts GLSL snippets right after the `#version` / `precision` header of
 * `src` (blank and `//` comment lines between header lines are allowed).
 * A `#line` directive follows the snippets so compile errors in the main
 * source keep their original line numbers. Without a header the snippets
 * are prepended.
 */
export function withIncludes(src: string, ...snippets: string[]): string {
  if (snippets.length === 0) return src;
  const lines = src.split(/\r?\n/);
  let headerEnd = -1; // index of the last header line
  for (let i = 0; i < lines.length; i++) {
    if (HEADER_LINE.test(lines[i])) headerEnd = i;
    else if (!SKIPPABLE_LINE.test(lines[i])) break;
  }
  const body = snippets.map((s) => s.replace(/\s+$/, '')).join('\n');
  if (headerEnd < 0) return `${body}\n#line 1\n${src}`;
  const head = lines.slice(0, headerEnd + 1);
  const rest = lines.slice(headerEnd + 1);
  // GLSL ES 3.00: the line after `#line n` is line n (1-based).
  return [...head, body, `#line ${headerEnd + 2}`, ...rest].join('\n');
}
