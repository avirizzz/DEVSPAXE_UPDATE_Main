// Finds the code inside ordinary sentences — `if`, `this.next`, `arr[i]`,
// `printf()`, `List<String>`, `#include <iostream>` — so notes about a
// programming language read with the code standing out.
//
// Keywords that are also English words (if, for, while, class) are marked
// whenever they're written in lowercase — mode 'all', the default. Mode
// 'smart' marks them only when the sentence is clearly talking code ("for
// loop", "if-else", "if (x > 0)", "while n != 0", "the `if` keyword"), for
// notes where "for example" lighting up gets in the way. Either way the
// student's own lists win: `always` words are marked wherever they appear
// (any case, multi-word phrases too), `never` words are left alone.
//
// findCodeWords(text, { mode, always, never }) → [{ from, to, kind, tip? }], non-overlapping, sorted.
// kinds: kw (keyword) · type · fn (call) · member (names, fields, indexes) · lit · op · custom (your words)

const TIPS = {
  if: 'if — runs a block only when its condition is true',
  else: 'else — the branch taken when the if condition is false',
  elif: 'elif — Python’s “else if”: another condition to try',
  for: 'for — a loop that repeats once per item or step',
  foreach: 'foreach — loops over every item in a collection',
  while: 'while — repeats a block as long as its condition stays true',
  do: 'do … while — runs the block once, then repeats while the condition holds',
  switch: 'switch — picks a branch by matching a value against cases',
  case: 'case — one branch of a switch',
  break: 'break — leaves the nearest loop or switch immediately',
  continue: 'continue — skips to the next round of the loop',
  return: 'return — ends the function and hands back a value',
  try: 'try — runs code that might fail, with catch handling the error',
  catch: 'catch — handles an error thrown inside try',
  except: 'except — Python’s catch: handles an error raised in try',
  finally: 'finally — runs after try/catch whether or not there was an error',
  throw: 'throw — raises an error',
  raise: 'raise — Python: throws an error',
  class: 'class — a blueprint for objects: data plus the methods that act on it',
  struct: 'struct — groups related values into one type',
  enum: 'enum — a type with a fixed set of named values',
  interface: 'interface — a contract of methods a class promises to provide',
  extends: 'extends — inherits from a parent class',
  implements: 'implements — promises to provide an interface’s methods',
  new: 'new — creates an object (allocates memory for it)',
  this: 'this — the current object, inside its own methods',
  self: 'self — Python: the current object, inside its own methods',
  def: 'def — Python: defines a function',
  function: 'function — defines a reusable block of code',
  lambda: 'lambda — a small unnamed function',
  const: 'const — a value that can’t be reassigned',
  let: 'let — declares a block-scoped variable (JavaScript)',
  var: 'var — declares a variable',
  static: 'static — belongs to the class itself, not to each object',
  public: 'public — visible from anywhere',
  private: 'private — visible only inside its own class',
  protected: 'protected — visible to the class and its subclasses',
  virtual: 'virtual — a method subclasses can override (C++)',
  abstract: 'abstract — must be completed by a subclass',
  import: 'import — brings in code from another module',
  async: 'async — marks a function that works with await',
  await: 'await — waits for a promise / async result',
  yield: 'yield — hands back one value and pauses (generators)',
  typedef: 'typedef — gives an existing type a new name',
  namespace: 'namespace — groups names so they don’t clash',
  int: 'int — a whole number',
  float: 'float — a number with a decimal point (single precision)',
  double: 'double — a number with a decimal point (double precision)',
  char: 'char — a single character',
  bool: 'bool — true or false',
  boolean: 'boolean — true or false',
  void: 'void — no value (a function that returns nothing)',
  string: 'string — text',
  String: 'String — text (Java)',
  long: 'long — a bigger whole number',
  unsigned: 'unsigned — a whole number that can’t be negative',
  size_t: 'size_t — an unsigned size or count (C/C++)',
  auto: 'auto — let the compiler work out the type (C++)',
  null: 'null — “no value” / no object',
  nullptr: 'nullptr — a pointer to nothing (C++)',
  NULL: 'NULL — a pointer to nothing (C)',
  None: 'None — Python’s “no value”',
  nil: 'nil — “no value”',
  undefined: 'undefined — a variable with no value yet (JavaScript)',
  true: 'true — boolean yes',
  false: 'false — boolean no',
  True: 'True — Python boolean yes',
  False: 'False — Python boolean no',
  instanceof: 'instanceof — checks whether an object is of a given class',
  typeof: 'typeof — gives the type of a value',
  sizeof: 'sizeof — the size of a type or value in bytes',
  printf: 'printf — prints formatted text (C)',
  println: 'println — prints a line',
  scanf: 'scanf — reads formatted input (C)',
  cout: 'cout — C++ standard output: cout << value',
  cin: 'cin — C++ standard input: cin >> variable',
  endl: 'endl — ends the line (C++)',
  std: 'std — the C++ standard library namespace',
  malloc: 'malloc — allocates memory (C)',
  free: 'free — releases memory from malloc (C)',
  print: 'print — writes to the output',
  len: 'len — Python: number of items',
  range: 'range — Python: a sequence of numbers to loop over',
};

// Never English — always code.
const STRONG = new Set([
  'elif', 'foreach', 'typedef', 'namespace', 'lambda', 'nullptr', 'NULL', 'None', 'nil', 'undefined', 'NaN',
  'int', 'bool', 'boolean', 'char', 'void', 'size_t', 'struct', 'enum', 'def', 'const', 'var', 'unsigned',
  'instanceof', 'typeof', 'sizeof', 'println', 'printf', 'scanf', 'cout', 'cin', 'endl', 'std', 'malloc',
  'True', 'False', 'String', 'async', 'await', 'nullptr', 'elseif', 'func', 'fn', 'impl', 'goto',
]);
// Code keywords that are also everyday English — marked only in a code context.
const AMBIGUOUS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return', 'try', 'catch',
  'except', 'finally', 'throw', 'raise', 'class', 'interface', 'extends', 'implements', 'new', 'this', 'self',
  'function', 'let', 'static', 'public', 'private', 'protected', 'virtual', 'abstract', 'import', 'yield',
  'float', 'double', 'long', 'string', 'auto', 'true', 'false', 'null', 'free', 'print', 'len', 'range',
]);
const TYPES = new Set(['int', 'float', 'double', 'char', 'bool', 'boolean', 'void', 'string', 'String', 'long', 'unsigned', 'size_t', 'auto', 'struct', 'enum']);
const LITERALS = new Set(['true', 'false', 'null', 'nullptr', 'NULL', 'None', 'nil', 'undefined', 'NaN', 'True', 'False']);
const FUNCS = new Set(['printf', 'println', 'scanf', 'malloc', 'free', 'print', 'len', 'range', 'sizeof', 'typeof']);

// What a keyword reads as when it's being talked about as code: "for loop", "if statement", "try-catch".
const CONSTRUCT = /^\s+(?:loops?|statements?|blocks?|clauses?|keywords?|ladders?|branch(?:es)?|constructs?|conditions?|checks?|operators?|pointers?|references?|methods?|variables?|types?|values?|exceptions?|errors?|labels?)\b/i;
const QUOTE_BEFORE = /["'“‘`]$/;
const QUOTE_AFTER = /^["'”’`]/;
const kindOf = (w) => (LITERALS.has(w) ? 'lit' : TYPES.has(w) ? 'type' : FUNCS.has(w) ? 'fn' : 'kw');

function looksLikeCode(word, before, after) {
  if (QUOTE_BEFORE.test(before) && QUOTE_AFTER.test(after)) return true; // "the 'if' keyword"
  if (/^\s*[({:;]/.test(after) && !/^\s*:\s+[A-Z]/.test(after)) return true; // if (x)  else {  else:  return;
  if (/^-(?:else|if|catch|while|case|finally|loop|statement)\b/i.test(after) || /\b(?:else|do|try|if|switch)-$/i.test(before)) return true; // if-else, do-while
  if (/^\s?\/\s?(?:else|elif|if|while|catch)\b/.test(after) || /\b(?:if|else|try)\s?\/\s?$/.test(before)) return true; // if/else
  if ((word === 'else' && /^\s+if\b/.test(after)) || (word === 'if' && /\belse\s+$/.test(before))) return true; // else if
  if (CONSTRUCT.test(after)) {
    // "for values of x", "for example": only the loop words take "values/types"
    const noun = after.match(CONSTRUCT)[0].trim().toLowerCase();
    if (/^(?:values?|types?)$/.test(noun)) return word === 'return';
    if (/^(?:conditions?|checks?|errors?|exceptions?)$/.test(noun) && word === 'for') return false;
    return true;
  }
  // a condition right after: if x > 0, while n != 0, for i in range(n), for i = 0
  if (/^(?:if|while|for|elif|until|unless)$/.test(word) && /^\s+[A-Za-z_][\w.[\]]*\s*(?:==|!=|<=|>=|<|>|=|\+=|-=|%|\bin\s+(?:range|[A-Za-z_]\w*\s*[([.:]|[a-z_]+\b(?=\s*:)))/.test(after)) return true;
  // a type followed by a declaration: double avg = …, float x;
  if (TYPES.has(word) && /^\s+\*?[A-Za-z_]\w*\s*(?:=|;|,|\)|\[)/.test(after)) return true;
  // literals in a comparison / assignment / return: returns true, x == null, = false
  if (LITERALS.has(word) && /(?:returns?|==|!=|===|=|evaluates to|set to)\s*$/i.test(before)) return true;
  // "use break to leave the loop", "with continue inside a loop"
  if (/\b(?:use|uses|using|with|add|write)\s+$/i.test(before) && /^\s+(?:to|when|inside|in|at|after|before)\b/.test(after)) return true;
  if (word === 'new' && /^\s+[A-Z]\w*\s*[(<[]/.test(after)) return true; // new ArrayList<>()
  if (word === 'return' && /^\s+(?:[A-Za-z_]\w*\s*[-+*/%(;[]|-?[\d(]|-[A-Za-z_]|true|false|null|None)/.test(after) && /(?:^|[.;:\n]\s*|\)\s*|\{\s*)$/.test(before)) return true; // return x + 1;
  return false;
}

const RULES = [
  // #include <iostream>, #define MAX 100
  { kind: 'kw', re: /#(?:include|define|pragma|ifndef|ifdef|endif|undef)\b(?:\s*(?:<[\w./]+>|"[\w./]+"))?/g },
  // List<String>, vector<int>, Map<K, V>
  { kind: 'type', re: /\b[A-Za-z_]\w*<(?:[\w\s,*:]|<[\w\s,*:]*>){0,40}>/g },
  // calls with short args: printf("hi"), arr.push(x), max(a, b), main()
  { kind: 'fn', re: /\b[A-Za-z_$][\w$]*(?:(?:\.|->|::)[A-Za-z_$][\w$]*)*\((?!s\)|es\))[^()\n]{0,30}\)/g },
  // a call whose args run long: just the name — sort(…
  { kind: 'fn', re: /\b[A-Za-z_$][\w$]*(?:(?:\.|->|::)[A-Za-z_$][\w$]*)*(?=\()/g },
  // this.next, System.out.println, std::cout, node->left (not e.g. / i.e. / a.m.)
  { kind: 'member', re: /\b[A-Za-z_$][\w$]*(?:(?:\.|->|::)[A-Za-z_$][\w$]*)+\b/g, skip: (m) => /^(?:[A-Za-z]\.)+[A-Za-z]$/.test(m) || /^(?:e\.g|i\.e|a\.m|p\.m|vs|etc)$/i.test(m) },
  // arr[i], dp[i][j], nums[0]
  { kind: 'member', re: /\b[A-Za-z_]\w*(?:\[[^\]\s]{1,20}\])+/g },
  // i++, n--, --i, (not the language name C++) ==, !=, <=, >=, &&, ||, +=, ->, =>, ::, <<, >>
  { kind: 'op', re: /\b[A-Za-z_]\w*(?:\+\+|--)(?!\w)|(?<![\w-])(?:\+\+|--)[A-Za-z_]\w*|===|!==|==|!=|<=|>=|&&|\|\||\+=|-=|\*=|\/=|%=|=>|<<|>>|(?<=\s)%(?=\s)/g, skip: (m) => m === 'C++' },
  // keywords — the always-code ones, and the English ones in context
  { kind: 'word', re: /\b[A-Za-z_]+\b/g },
  // maxValue, ArrayList, max_value, MAX_SIZE
  { kind: 'member', re: /\b[a-z]{2,}(?:[A-Z][a-z0-9]+)+\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g },
  { kind: 'type', re: /\b[A-Z][a-z]+(?:[A-Z][a-z0-9]+)+\b/g },
];

const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "my words" → one regex, longest first so "binary search tree" beats "binary search"
const customCache = new Map();
function customRule(words) {
  const key = words.join('\u0000');
  if (!customCache.has(key)) {
    const alts = [...words].sort((a, b) => b.length - a.length).map(escape).join('|');
    customCache.set(key, { kind: 'custom', re: new RegExp(`(?<![\\w$])(?:${alts})(?![\\w$])`, 'gi') });
  }
  return customCache.get(key);
}

export function findCodeWords(text, { mode = 'all', always = [], never = [] } = {}) {
  const out = [];
  const taken = new Uint8Array(text.length);
  const skipWords = new Set(never.map((w) => w.toLowerCase()));
  const free = (a, b) => { for (let i = a; i < b; i++) if (taken[i]) return false; return true; };
  const take = (from, to, kind, tip) => { for (let i = from; i < to; i++) taken[i] = 1; out.push(tip ? { from, to, kind, tip } : { from, to, kind }); };
  const mine = always.map((w) => w.trim()).filter(Boolean);
  const rules = mine.length ? [customRule(mine), ...RULES] : RULES;

  for (const rule of rules) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text))) {
      const word = m[0];
      const from = m.index, to = from + word.length;
      if (!word || !free(from, to) || rule.skip?.(word)) continue;
      if (rule.kind === 'custom') { take(from, to, 'custom', TIPS[word.toLowerCase()] || TIPS[word]); continue; }
      if (skipWords.has(word.toLowerCase())) continue;
      if (rule.kind === 'word') {
        const lower = word.toLowerCase();
        const ambiguous = AMBIGUOUS.has(word) || (word !== lower && AMBIGUOUS.has(lower)); // If, While at a sentence start
        let code = STRONG.has(word);
        if (!code && ambiguous) {
          const context = () => looksLikeCode(lower, text.slice(Math.max(0, from - 24), from), text.slice(to, to + 40));
          // 'all': every lowercase keyword; a capitalised one ("If statements…") still needs the code context
          code = mode === 'all' && word === lower ? true : context();
        }
        if (!code) continue;
        take(from, to, kindOf(STRONG.has(word) ? word : lower), TIPS[word] || TIPS[lower]);
        continue;
      }
      // a call or member chain gets the tip of its last name: printf(), std::cout
      const name = word.match(/([A-Za-z_]\w*)(?=\(|$|\[)/)?.[1] || word.split(/\.|->|::/).pop();
      take(from, to, rule.kind, rule.kind === 'fn' || rule.kind === 'member' ? TIPS[name] : undefined);
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
