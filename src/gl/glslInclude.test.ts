import { describe, expect, it } from 'vitest';
import { withIncludes } from './glslInclude.ts';

const SNIP = 'float helper() { return 1.0; }';

describe('withIncludes', () => {
  it('inserts after #version and precision, then restores line numbers', () => {
    const src = '#version 300 es\nprecision highp float;\n\nuniform float a;\nvoid main() {}';
    const out = withIncludes(src, SNIP).split('\n');
    expect(out[0]).toBe('#version 300 es');
    expect(out[1]).toBe('precision highp float;');
    expect(out[2]).toBe(SNIP);
    expect(out[3]).toBe('#line 3');
    // The original line 3 (blank) follows the #line directive.
    expect(out.slice(4)).toEqual(['', 'uniform float a;', 'void main() {}']);
  });

  it('handles multiple precision lines with comments in between', () => {
    const src = '#version 300 es\n// comment\nprecision highp float;\nprecision highp int;\nout vec4 c;';
    const out = withIncludes(src, 'A', 'B').split('\n');
    expect(out.slice(0, 4)).toEqual(['#version 300 es', '// comment', 'precision highp float;', 'precision highp int;']);
    expect(out.slice(4)).toEqual(['A', 'B', '#line 5', 'out vec4 c;']);
  });

  it('does not treat later precision statements as header', () => {
    const src = '#version 300 es\nuniform float a;\nprecision lowp float;';
    const out = withIncludes(src, SNIP).split('\n');
    expect(out[1]).toBe(SNIP);
    expect(out[3]).toBe('uniform float a;');
  });

  it('prepends without a header and returns src unchanged without snippets', () => {
    expect(withIncludes('void main() {}', SNIP)).toBe(`${SNIP}\n#line 1\nvoid main() {}`);
    expect(withIncludes('#version 300 es\nx')).toBe('#version 300 es\nx');
  });

  it('accepts CRLF sources', () => {
    const out = withIncludes('#version 300 es\r\nprecision highp float;\r\nvoid main() {}', SNIP).split('\n');
    expect(out[2]).toBe(SNIP);
    expect(out[4]).toBe('void main() {}');
  });
});
