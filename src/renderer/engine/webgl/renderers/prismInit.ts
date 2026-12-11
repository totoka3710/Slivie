import Prism from 'prismjs';

// Ensure globalThis.Prism is registered before any prismjs/components/* module executes in ESM/Vite
const g = globalThis as unknown as { Prism?: typeof Prism };
if (!g.Prism) {
  g.Prism = Prism;
}

export { Prism };
