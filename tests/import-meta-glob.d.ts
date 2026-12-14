// Vite's `import.meta.glob`, which vitest transforms at load time. Declared here
// because the `vite/client` types are not reachable from the project root.
interface ImportMeta {
  glob(pattern: string | string[]): Record<string, () => Promise<unknown>>;
}
