// Starter versions of files a Dockerfile or script needs but you haven't
// written yet (package.json, requirements.txt, server.js, entrypoint.sh…),
// so a build can go on and show what happens next instead of stopping.

const STARTER_BUILD = "node -e \"require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','<h1>Hello from the build</h1>')\"";
const STARTERS = [
  [/(^|\/)package\.json$/, () => `${JSON.stringify({ name: 'app', version: '1.0.0', private: true, scripts: { start: 'node server.js', build: STARTER_BUILD, test: "node -e \"console.log('no tests yet')\"" } }, null, 2)}\n`],
  [/(^|\/)package-lock\.json$/, () => `${JSON.stringify({ name: 'app', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'app', version: '1.0.0' } } }, null, 2)}\n`],
  [/(^|\/)requirements[^/]*\.txt$/, () => '# Python packages, one per line — e.g. flask\n'],
  [/(^|\/)go\.mod$/, () => 'module app\n\ngo 1.22\n'],
  // an entrypoint script sets things up, then runs the CMD it's handed
  [/(^|\/)(docker-)?entrypoint\.sh$/, (n) => `#!/bin/sh\necho "Starting (${n})…"\nexec "$@"\n`],
  [/\.sh$/, (n) => `#!/bin/sh\necho "Hello from ${n}!"\nif [ $# -gt 0 ]; then echo "Arguments: $*"; fi\n`],
  [/\.(js|mjs|cjs|ts)$/, (n) => `console.log('Hello from ${n}!');\n`],
  [/\.py$/, (n) => `print("Hello from ${n}!")\n`],
  [/\.java$/, (n) => { const cls = n.split('/').pop().replace(/\.java$/, ''); return `public class ${cls} {\n  public static void main(String[] args) {\n    System.out.println("Hello from ${cls}!");\n  }\n}\n`; }],
  [/\.go$/, () => 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hello from Go!")\n}\n'],
  [/\.c$/, () => '#include <stdio.h>\n\nint main(void) {\n  printf("Hello from C!\\n");\n  return 0;\n}\n'],
  [/\.(cpp|cc|cxx)$/, () => '#include <iostream>\n\nint main() {\n  std::cout << "Hello from C++!" << std::endl;\n}\n'],
  [/\.html?$/, () => '<!doctype html>\n<h1>Hello from the container</h1>\n'],
  [/\.json$/, () => '{}\n'],
  [/\.(txt|md)$/, (n) => `Hello from ${n}\n`],
];
export const starterFor = (name) => (STARTERS.find(([re]) => re.test(name))?.[1](name.split('/').pop()) ?? '');
// package*.json → package.json, *.py → main.py
export function concreteName(pattern) {
  if (!/[*?]/.test(pattern)) return pattern;
  const dropped = pattern.replace(/[*?]/g, '');
  const base = dropped.split('/').pop();
  return /^[\w-]+\.\w+$/.test(base) ? dropped : pattern.replace(/\*+/g, 'main').replace(/\?/g, 'x');
}
