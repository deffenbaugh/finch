// Minimal typings for the Node built-ins used by tests that call R (the app itself never uses Node).
declare module "node:child_process" {
  export function execFileSync(file: string, args?: string[], options?: Record<string, unknown>): string;
}
declare module "node:fs" {
  export function mkdtempSync(prefix: string): string;
  export function writeFileSync(path: string, data: string): void;
  export function readFileSync(path: string, encoding: "utf8"): string;
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
