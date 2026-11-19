// @vitest-environment node
// Requirement 15.12: no file under src/ mentions the removed fist / Monster mode / Shatter code.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SRC = new URL('./', import.meta.url);
const SELF = 'removal.test.ts';

// Built from fragments so this file's own text never contains a whole term.
const TERMS: readonly string[] = [
  ['Shatter', 'Pass'], ['Shatter', 'Driver'], ['Present', 'Pass'], ['Stepped', 'Clock'],
  ['Mode', 'Controller'], ['Mode', 'State'], ['Transition', 'Driver'], ['Immediate', 'Driver'],
  ['Gesture', 'Class'], ['Gesture', 'Mode'], ['Gesture', 'Event'], ['classify', '('], ['rearm', '('],
  ['begin', 'Shatter'], ['burst', 'StartMs'], ['step', 'TimeSec'], ['targets', '.normal'],
  ['FIST', '_HOLD_MS'], ['OPEN_PALM', '_HOLD_MS'], ['TRIGGER', '_COOLDOWN_MS'], ['RETURN', '_COOLDOWN_MS'],
  ['SHATTER', '_CRACK_MS'], ['SHATTER', '_SEPARATE_MS'], ['STEP', '_RATE'],
].map((parts) => parts.join(''));

/** Every file under `dir`, as paths relative to src/ with forward slashes. */
function walk(dir: URL, rel = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = rel + name;
    if (statSync(new URL(name, dir)).isDirectory()) out.push(...walk(new URL(name + '/', dir), path + '/'));
    else out.push(path);
  }
  return out;
}

describe('removed code search (15.12)', () => {
  it('lists all 24 terms', () => {
    expect(new Set(TERMS).size).toBe(24);
  });

  it('finds no removed-code term anywhere under src/ (case-sensitive)', () => {
    const files = walk(SRC).filter((f) => f !== SELF);
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('app/App.ts');
    const hits: string[] = [];
    for (const file of files) {
      const lines = readFileSync(new URL(file, SRC), 'utf8').split('\n');
      lines.forEach((line, i) => {
        for (const term of TERMS) if (line.includes(term)) hits.push(`${file}:${i + 1}: ${term}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

// Franchise names that must not appear anywhere in the shipped project (case-insensitive).
const ROOT = new URL('../', import.meta.url);
const FRANCHISE_TERMS: readonly string[] = [['spi', 'der'], ['mar', 'vel'], ['kuz', 'zy']].map((p) => p.join(''));
/** Text files only; binaries (.png, .bin, .task, .tflite, .wasm, ...) are skipped. */
const TEXT_EXT = /\.(ts|js|mjs|json|glsl|html|css|txt|md|svg)$/i;

describe('franchise name search', () => {
  it('finds no franchise name in src/, scripts/, public/, steering or the root files', () => {
    const files = [
      ...['src/', 'scripts/', 'public/'].flatMap((d) => walk(new URL(d, ROOT), d).filter((f) => TEXT_EXT.test(f))),
      ...walk(new URL('.kiro/steering/', ROOT), '.kiro/steering/').filter((f) => f.endsWith('.md')),
      'index.html',
      'package.json',
      'NOTICE',
    ].filter((f) => f !== 'src/' + SELF);
    expect(files).toContain('src/app/palette.ts');
    expect(files).toContain('public/models/skull.json');
    expect(files.some((f) => f.endsWith('.bin') || f.endsWith('.wasm'))).toBe(false);
    const hits: string[] = [];
    for (const file of files) {
      const lines = readFileSync(new URL(file, ROOT), 'utf8').toLowerCase().split('\n');
      lines.forEach((line, i) => {
        for (const term of FRANCHISE_TERMS) if (line.includes(term)) hits.push(`${file}:${i + 1}: ${term}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
