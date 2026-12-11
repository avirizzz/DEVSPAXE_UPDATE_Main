import katex from 'katex';

// Formulas in notes are stored as LaTeX and drawn with KaTeX.

const cache = new Map();
/** KaTeX HTML for `latex`; a bad formula renders its source in red rather than throwing. */
export function renderMath(latex, display = false, output = 'html') {
  const key = `${display ? 'D' : 'I'}${output}\u0000${latex}`;
  if (!cache.has(key)) {
    if (cache.size > 500) cache.clear();
    cache.set(key, katex.renderToString(latex || '\\square', { displayMode: display, throwOnError: false, output, strict: 'ignore', trust: false }));
  }
  return cache.get(key);
}

const GREEK = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'phi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Pi', 'Sigma', 'Phi', 'Psi', 'Omega'];

/**
 * Plain typing → LaTeX, for turning selected text into a formula:
 *   x^2 + y^2 = r^2        (already fine)
 *   sqrt(b^2 - 4ac)        → \sqrt{b^2 - 4ac}
 *   (a+b)/2, 1/2           → \frac{a+b}{2}, \frac{1}{2}
 *   alpha, theta, pi       → \alpha, \theta, \pi
 *   <=  >=  !=  ->  +-  *  → \le \ge \ne \to \pm \cdot
 *   sum, integral, inf     → \sum \int \infty
 *   x^(n+1)                → x^{n+1}
 * Anything already written as LaTeX (with backslashes) is left alone.
 */
export function plainToLatex(text) {
  let s = String(text || '').trim();
  if (/\\[a-zA-Z]/.test(s)) return s;
  const fn = (name, latex) => {
    const re = new RegExp(`\\b${name}\\(`, 'g');
    let m;
    while ((m = re.exec(s))) {
      let depth = 1, i = m.index + m[0].length;
      for (; i < s.length && depth; i++) { if (s[i] === '(') depth++; else if (s[i] === ')') depth--; }
      if (depth) break;
      const inner = s.slice(m.index + m[0].length, i - 1);
      s = `${s.slice(0, m.index)}${latex}{${inner}}${s.slice(i)}`;
      re.lastIndex = m.index + latex.length;
    }
  };
  fn('sqrt', '\\sqrt');
  // ^( … ) and _( … ) → ^{ … }
  s = s.replace(/([\^_])\(([^()]*)\)/g, '$1{$2}');
  // (a+b)/(c-d), (a+b)/2, 1/2, x/y
  const atom = String.raw`(\([^()]+\)|[A-Za-z0-9.]+|\\sqrt\{[^{}]*\})`;
  s = s.replace(new RegExp(`${atom}\\s*/\\s*${atom}`, 'g'), (_, a, b) => `\\frac{${a.replace(/^\((.*)\)$/, '$1')}}{${b.replace(/^\((.*)\)$/, '$1')}}`);
  s = s.replace(/<=/g, '\\le ').replace(/>=/g, '\\ge ').replace(/!=/g, '\\ne ').replace(/->/g, '\\to ').replace(/=>/g, '\\Rightarrow ').replace(/\+-/g, '\\pm ').replace(/~=/g, '\\approx ');
  s = s.replace(/(\S)\s*\*\s*(\S)/g, '$1 \\cdot $2');
  s = s.replace(/\binf(inity)?\b/g, '\\infty').replace(/\bsum\b/g, '\\sum').replace(/\bintegral\b|\bint\b/g, '\\int').replace(/\bprod\b/g, '\\prod').replace(/\blim\b/g, '\\lim');
  s = s.replace(new RegExp(`\\b(${GREEK.join('|')})\\b`, 'g'), '\\$1');
  return s.replace(/\s{2,}/g, ' ').trim();
}

/** A row of quick-insert buttons for the formula editor: [label (LaTeX for the button face), what gets inserted, tooltip] */
export const MATH_PALETTE = [
  ['\\frac{a}{b}', '\\frac{#@}{#?}', 'Fraction ( / )'],
  ['x^{n}', '#@^{#?}', 'Power ( ^ )'],
  ['x_{i}', '#@_{#?}', 'Subscript ( _ )'],
  ['\\sqrt{x}', '\\sqrt{#@}', 'Square root (sqrt)'],
  ['\\sqrt[n]{x}', '\\sqrt[#?]{#@}', 'nth root'],
  ['\\sum_{i=1}^{n}', '\\sum_{#?}^{#?}', 'Sum (sum)'],
  ['\\int_{a}^{b}', '\\int_{#?}^{#?}', 'Integral (int)'],
  ['\\lim_{x\\to 0}', '\\lim_{#?\\to #?}', 'Limit (lim)'],
  ['\\frac{d}{dx}', '\\frac{d}{d#?}', 'Derivative'],
  ['\\vec{v}', '\\vec{#@}', 'Vector'],
  ['\\hat{y}', '\\hat{#@}', 'Hat (estimate)'],
  ['\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}', '\\begin{bmatrix}#?&#?\\\\#?&#?\\end{bmatrix}', 'Matrix'],
  ['\\pm', '\\pm', 'Plus or minus (+-)'],
  ['\\times', '\\times', 'Times'],
  ['\\cdot', '\\cdot', 'Dot (*)'],
  ['\\le', '\\le', 'Less or equal (<=)'],
  ['\\ge', '\\ge', 'Greater or equal (>=)'],
  ['\\ne', '\\ne', 'Not equal (!=)'],
  ['\\approx', '\\approx', 'Approximately (~=)'],
  ['\\to', '\\to', 'Arrow (->)'],
  ['\\infty', '\\infty', 'Infinity (infty)'],
  ['\\partial', '\\partial', 'Partial'],
  ['\\nabla', '\\nabla', 'Gradient (nabla)'],
  ['\\in', '\\in', 'Element of'],
  ['\\alpha', '\\alpha', 'alpha'],
  ['\\beta', '\\beta', 'beta'],
  ['\\theta', '\\theta', 'theta'],
  ['\\lambda', '\\lambda', 'lambda'],
  ['\\mu', '\\mu', 'mu'],
  ['\\sigma', '\\sigma', 'sigma'],
  ['\\pi', '\\pi', 'pi'],
  ['\\Delta', '\\Delta', 'Delta'],
];
