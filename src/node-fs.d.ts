// Minimal typing for the Node built-in used by the asset tests (vitest runs in Node; the app never imports it).
declare module 'node:fs' {
  export function readFileSync(path: URL): Uint8Array;
  export function readFileSync(path: URL, encoding: 'utf8'): string;
  export function readdirSync(path: URL): string[];
  export function statSync(path: URL): { isDirectory(): boolean };
  export function existsSync(path: URL): boolean;
}
