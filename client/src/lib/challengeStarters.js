/**
 * Starter code for a Daily Challenge DSA problem, in every language the code
 * block can run: Python, JavaScript, C++ and Java.
 *
 * Each parameter gets one type, inferred across all of the problem's tests, so
 * the starters have real signatures (`int solve(vector<int>& nums, int target)`).
 *
 * The starter is only what the student edits: a comment or two and the solve()
 * stub. Everything that makes it a program (includes, TreeNode, the JSON
 * parser, main) is the hidden harness, { before, after }, which the code block
 * wraps around the student's text when it runs (see runnableCode). `before`
 * never adds a line, so compiler and runtime errors point at the student's
 * own line numbers: it is empty, or sits on the student's first line, or (C++)
 * ends with a #line directive.
 *
 * Types are strings: a base (`int`, `long`, `double`, `bool`, `string`, `int?`,
 * `tree`, `graph`, `json`) plus one `[]` per list level: `int[][]`, `int?[]`.
 */

export const STARTER_LANGUAGES = ['python', 'javascript', 'cpp', 'java'];
/** Bump when the generated code changes, so old notes get the new starters. */
export const STARTER_VERSION = 2;

const INT_MAX = 2147483647;
const NO_INPUT = 'No input. Press Run tests to check your solution.';

// ── types ──

const ty = (b, d = 0) => ({ b, d });
const JSON_T = ty('json');
const isInt32 = (v) => Number.isInteger(v) && Math.abs(v) <= INT_MAX;

function isTree(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  if (!('val' in v) || !isInt32(v.val)) return false;
  return Object.keys(v).every((k) => k === 'val' || ((k === 'left' || k === 'right') && (v[k] == null || isTree(v[k]))));
}

function typeOfValue(v) {
  if (v == null) return ty('null');
  if (typeof v === 'boolean') return ty('bool');
  if (typeof v === 'number') return ty(Number.isInteger(v) ? (isInt32(v) ? 'int' : 'long') : 'double');
  if (typeof v === 'string') return ty('string');
  if (Array.isArray(v)) {
    const el = v.reduce((acc, x) => unify(acc, typeOfValue(x)), ty('unknown'));
    return el.b === 'json' ? JSON_T : ty(el.b, el.d + 1);
  }
  if (isTree(v)) return ty('tree');
  const keys = Object.keys(v);
  if (!keys.length) return ty('emptyObject');
  if (keys.every((k) => /^-?\d+$/.test(k) && Array.isArray(v[k]) && v[k].every(isInt32))) return ty('graph');
  return JSON_T;
}

const NUMERIC = ['int', 'long', 'double'];
const SAME_DEPTH = {
  'null+int': 'int?', 'null+int?': 'int?', 'int+int?': 'int?', 'null+tree': 'tree', 'emptyObject+graph': 'graph',
};

function unify(a, b) {
  if (a.b === 'json' || b.b === 'json') return JSON_T;
  // An empty list fits any list at least as deep.
  if (a.b === 'unknown' || b.b === 'unknown') {
    const [u, o] = a.b === 'unknown' ? [a, b] : [b, a];
    if (o.b === 'unknown') return ty('unknown', Math.max(u.d, o.d));
    return o.d >= u.d ? o : JSON_T;
  }
  if (a.d !== b.d) return JSON_T;
  if (a.b === b.b) return a;
  if (NUMERIC.includes(a.b) && NUMERIC.includes(b.b)) return ty(NUMERIC[Math.max(NUMERIC.indexOf(a.b), NUMERIC.indexOf(b.b))], a.d);
  const merged = SAME_DEPTH[`${a.b}+${b.b}`] || SAME_DEPTH[`${b.b}+${a.b}`];
  return merged ? ty(merged, a.d) : JSON_T;
}

function settle(t) {
  if (t.b === 'unknown') return ty('int', t.d);
  if (t.b === 'null' || t.b === 'int?') return t.d ? ty('int?', t.d) : JSON_T;
  if (t.b === 'emptyObject' || t.b === 'json') return JSON_T;
  if (t.b === 'graph' && t.d) return JSON_T;
  return t;
}

const show = (t) => t.b + '[]'.repeat(t.d);
function parseType(s) {
  const m = /^(.*?)((?:\[\])*)$/.exec(s);
  return ty(m[1], m[2].length / 2);
}

/** The one type that fits every given value of a parameter. */
export function inferType(values) {
  return show(settle(values.reduce((acc, v) => unify(acc, typeOfValue(v)), ty('unknown'))));
}

/** A problem's parameters: the declared ones, then any extra key its tests pass. */
export function dsaParams(item) {
  const names = [...(item.params || [])];
  (item.tests || []).forEach((t) => Object.keys(t.in || {}).forEach((k) => { if (!names.includes(k)) names.push(k); }));
  return names;
}

/**
 * { params: [{ name, type, example }], returns } for a problem. `example` is a
 * sample value, used to describe parameters that stay raw JSON.
 */
export function dsaSignature(item) {
  const tests = item.tests || [];
  const params = dsaParams(item).map((name) => {
    const values = tests.filter((t) => t.in && name in t.in).map((t) => t.in[name]);
    const type = inferType(values);
    const sample = values.find((v) => v != null && (typeof v !== 'object' || Object.keys(v).length)) ?? values.find((v) => v != null);
    return { name, type, example: sample };
  });
  const outs = tests.map((t) => t.out);
  const returns = outs.length && outs.every(Number.isInteger) && outs.some((o) => !isInt32(o)) ? 'long' : 'int';
  return { params, returns };
}

// ── identifiers ──

const words = (s) => new Set(s.split(' '));
const KEYWORDS = {
  python: words('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'),
  javascript: words('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'),
  // C++ keywords, plus the std names a `using namespace std` solution reaches for.
  cpp: words('alignas alignof and and_eq asm auto bitand bitor bool break case catch char char16_t char32_t class compl const const_cast constexpr continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while xor xor_eq array bitset deque list map optional pair queue set stack string tuple vector'),
  java: words('abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public record return short static strictfp super switch synchronized this throw throws transient true try var void volatile while yield'),
};

function safeIdent(name, lang) {
  let s = String(name).replace(/[^A-Za-z0-9_]/g, '_');
  if (!s || /^[0-9]/.test(s)) s = `_${s}`;
  if (KEYWORDS[lang].has(s)) s += '_';
  return s;
}

export const pyIdent = (name) => safeIdent(name, 'python');

function idents(params, lang) {
  const used = new Set();
  return params.map((p) => {
    let s = safeIdent(p.name, lang);
    while (used.has(s)) s += '_';
    used.add(s);
    return s;
  });
}

// ── shared pieces ──

/** Marks a runner. Text that already has one (a v1 starter the student edited) runs as it is. */
export const RUNNER_MARK = '---- runner: do not edit ----';

const q = (s) => JSON.stringify(s);
const uses = (params, base) => params.some((p) => parseType(p.type).b === base);

/** A sample value as one line of JSON, safe to put in a comment. */
function exampleText(value) {
  const s = (JSON.stringify(value) ?? 'null').replace(/\*\//g, '* /');
  return s.length > 110 ? `${s.slice(0, 107)}...` : s;
}

const headline = (item) => `${String(item.title || 'Daily challenge').replace(/\s+/g, ' ')}: write solve(), then press Run tests to check it.`;

// ── Python ──

function pyHint(type) {
  const { b, d } = parseType(type);
  let h = {
    int: 'int', long: 'int', double: 'float', bool: 'bool', string: 'str',
    'int?': 'Optional[int]', tree: 'Optional[TreeNode]', graph: 'Dict[int, List[int]]', json: 'JSON',
  }[b];
  for (let i = 0; i < d; i++) h = `List[${h}]`;
  return h;
}

function pyConvert(type, expr, depth = 0) {
  const { b, d } = parseType(type);
  if (b !== 'tree' && b !== 'graph') return expr;
  if (d === 0) return `${b === 'tree' ? '_tree' : '_graph'}(${expr})`;
  const x = `_x${depth}`;
  return `[${pyConvert(show(ty(b, d - 1)), x, depth + 1)} for ${x} in (${expr} or [])]`;
}

// Python's types live in a comment: the harness comes after the student's code
// (nothing can share a line with `def`), so annotations would have no names to use.
function pythonStarter(item) {
  const { params } = dsaSignature(item);
  const names = idents(params, 'python');
  const lines = [`# ${headline(item)}`];
  if (uses(params, 'tree')) lines.push('# class TreeNode: val, left, right');
  params.forEach((p, i) => {
    if (p.type === 'json') lines.push(`# ${names[i]} is the parsed JSON (dicts and lists), e.g. ${exampleText(p.example)}`);
  });
  lines.push(
    `# ${params.map((p, i) => `${names[i]}: ${pyHint(p.type)}`).join(', ')} -> int`,
    `def solve(${names.join(', ')}):`,
    '    # Write your solution here',
    '    pass',
    '',
  );
  return lines.join('\n');
}

function pythonHarness(item) {
  const { params } = dsaSignature(item);
  const lines = ['', `# ${RUNNER_MARK}`, 'import json as _json, sys as _sys', ''];
  if (uses(params, 'tree')) {
    lines.push(
      'class TreeNode:',
      '    def __init__(self, val=0, left=None, right=None):',
      '        self.val = val',
      '        self.left = left',
      '        self.right = right',
      '',
      'def _tree(node):',
      '    if node is None:',
      '        return None',
      "    return TreeNode(node.get('val', 0), _tree(node.get('left')), _tree(node.get('right')))",
      '',
    );
  }
  if (uses(params, 'graph')) {
    lines.push(
      'def _graph(adj):',
      '    return {int(k): v for k, v in (adj or {}).items()}',
      '',
    );
  }
  const args = params.map((p) => pyConvert(p.type, `_args.get(${q(p.name)})`));
  lines.push(
    '_raw = _sys.stdin.read()',
    'if not _raw.strip():',
    `    print(${q(NO_INPUT)})`,
    'else:',
    '    _args = _json.loads(_raw)',
    `    _result = solve(${args.join(', ')})`,
    '    if isinstance(_result, bool):',
    '        _result = int(_result)',
    "    print(_json.dumps(_result, separators=(',', ':')))",
    '',
  );
  return { before: '', after: lines.join('\n') };
}

// ── JavaScript ──

function jsType(type) {
  const { b, d } = parseType(type);
  const base = {
    int: 'number', long: 'number', double: 'number', bool: 'boolean', string: 'string',
    'int?': '(number|null)', tree: 'TreeNode', graph: 'Map<number, number[]>', json: 'JSON',
  }[b];
  if (b === 'tree' && d === 0) return 'TreeNode|null';
  return base + '[]'.repeat(d);
}

function jsConvert(type, expr, depth = 0) {
  const { b, d } = parseType(type);
  if (b !== 'tree' && b !== 'graph') return expr;
  if (d === 0) return `${b === 'tree' ? 'toTree' : 'toGraph'}(${expr})`;
  const x = `x${depth}`;
  return `(${expr} || []).map((${x}) => ${jsConvert(show(ty(b, d - 1)), x, depth + 1)})`;
}

function javascriptStarter(item) {
  const { params } = dsaSignature(item);
  const names = idents(params, 'javascript');
  const lines = [`// ${headline(item)}`];
  if (uses(params, 'tree')) lines.push('// class TreeNode { val, left, right }');
  params.forEach((p, i) => {
    if (p.type === 'json') lines.push(`// ${names[i]} is the parsed JSON, e.g. ${exampleText(p.example)}`);
  });
  lines.push(
    `// ${params.map((p, i) => `${names[i]}: ${jsType(p.type)}`).join(', ')} -> number`,
    `function solve(${names.join(', ')}) {`,
    '  // Write your solution here',
    '}',
    '',
  );
  return lines.join('\n');
}

const JS_TREE = 'class TreeNode { constructor(val = 0, left = null, right = null) { this.val = val; this.left = left; this.right = right; } } ';

function javascriptHarness(item) {
  const { params } = dsaSignature(item);
  const tree = uses(params, 'tree');
  const lines = [
    '',
    `// ${RUNNER_MARK}`,
    '// Run tests hands each test case (JSON) to this code as __STDIN__; under Node it is read from stdin.',
    '(function () {',
    "  const raw = typeof __STDIN__ === 'string' ? __STDIN__ : (typeof require === 'function' ? require('fs').readFileSync(0, 'utf8') : '');",
    `  if (!raw.trim()) { console.log(${q(NO_INPUT)}); return; }`,
    '  const args = JSON.parse(raw);',
  ];
  if (tree) lines.push('  const toTree = (node) => (node ? new TreeNode(node.val ?? 0, toTree(node.left), toTree(node.right)) : null);');
  if (uses(params, 'graph')) lines.push('  const toGraph = (adj) => new Map(Object.entries(adj || {}).map(([k, v]) => [Number(k), v]));');
  const args = params.map((p) => jsConvert(p.type, /^[A-Za-z_$][\w$]*$/.test(p.name) ? `args.${p.name}` : `args[${q(p.name)}]`));
  lines.push(
    `  let result = solve(${args.join(', ')});`,
    "  if (typeof result === 'boolean') result = result ? 1 : 0;",
    "  console.log(result === undefined ? 'undefined' : JSON.stringify(result));",
    '})();',
    '',
  );
  // The class shares the student's first line, so their line numbers hold.
  return { before: tree ? JS_TREE : '', after: lines.join('\n') };
}

// ── C++ ──

const CPP_INCLUDES = ['algorithm', 'array', 'bitset', 'cassert', 'climits', 'cmath', 'cstdint', 'cstdio', 'cstdlib', 'cstring', 'deque', 'functional', 'iostream', 'iterator', 'limits', 'list', 'map', 'numeric', 'optional', 'queue', 'set', 'sstream', 'stack', 'stdexcept', 'string', 'tuple', 'type_traits', 'unordered_map', 'unordered_set', 'utility', 'vector'];

function cppType(type) {
  const { b, d } = parseType(type);
  let t = {
    int: 'int', long: 'long long', double: 'double', bool: 'bool', string: 'string',
    'int?': 'optional<int>', tree: 'TreeNode*', graph: 'map<int, vector<int>>', json: 'Json',
  }[b];
  for (let i = 0; i < d; i++) t = `vector<${t}>`;
  return t;
}

function cppParam(type, name) {
  const { b, d } = parseType(type);
  const t = cppType(type);
  if (b === 'json') return `const Json& ${name}`;
  if (d > 0 || b === 'graph') return `${t}& ${name}`;
  return `${t} ${name}`;
}

const CPP_TREE = String.raw`struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    TreeNode(int x = 0, TreeNode* l = nullptr, TreeNode* r = nullptr) : val(x), left(l), right(r) {}
};`;

const CPP_JSON = String.raw`// A parsed JSON value. Ask what it is with isNull(), isBool(), isNumber(), isString(),
// isArray() or isObject(); read it with asInt(), asLong(), asDouble(), asBool() or
// asString(); walk it with size(), j[i], j["key"], has("key") and keys().
struct Json {
    enum Kind { Null, Bool, Number, String, Array, Object };
    Kind kind = Null;
    bool boolean = false;
    bool whole = false;      // a number written without a fraction or exponent
    long long integer = 0;
    double number = 0;
    string text;
    vector<Json> items;      // an array's elements, or an object's values
    vector<string> names;    // an object's keys, in input order

    bool isNull() const { return kind == Null; }
    bool isBool() const { return kind == Bool; }
    bool isNumber() const { return kind == Number; }
    bool isInt() const { return kind == Number && whole; }
    bool isString() const { return kind == String; }
    bool isArray() const { return kind == Array; }
    bool isObject() const { return kind == Object; }

    int asInt() const { return (int)integer; }
    long long asLong() const { return integer; }
    double asDouble() const { return number; }
    bool asBool() const { return kind == Bool ? boolean : integer != 0; }
    const string& asString() const { return text; }

    size_t size() const { return items.size(); }
    const vector<string>& keys() const { return names; }
    bool has(const string& key) const { return find(names.begin(), names.end(), key) != names.end(); }
    // A missing index or key gives a null Json, so lookups can be chained.
    template <class I, typename enable_if<is_integral<I>::value, int>::type = 0>
    const Json& operator[](I i) const {
        static const Json none;
        return i >= 0 && (size_t)i < items.size() ? items[(size_t)i] : none;
    }
    const Json& operator[](const string& key) const {
        static const Json none;
        for (size_t i = 0; i < names.size(); i++) if (names[i] == key) return items[i];
        return none;
    }
    const Json& operator[](const char* key) const { return (*this)[string(key)]; }
};`;

const CPP_PARSER = String.raw`namespace runner {

struct Parser {
    const string& s;
    size_t i = 0;
    explicit Parser(const string& src) : s(src) {}

    [[noreturn]] void fail(const string& why) const {
        throw runtime_error("Bad test input at character " + to_string(i) + ": " + why);
    }
    void ws() { while (i < s.size() && (s[i] == ' ' || s[i] == '\n' || s[i] == '\t' || s[i] == '\r')) i++; }
    bool at(char c) const { return i < s.size() && s[i] == c; }
    bool eat(const char* word) {
        size_t n = strlen(word);
        if (s.compare(i, n, word) != 0) return false;
        i += n;
        return true;
    }
    unsigned hex4() {
        if (i + 4 > s.size()) fail("bad \\u escape");
        unsigned v = 0;
        for (int k = 0; k < 4; k++) {
            char c = s[i++];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= (unsigned)(c - '0');
            else if (c >= 'a' && c <= 'f') v |= (unsigned)(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') v |= (unsigned)(c - 'A' + 10);
            else fail("bad \\u escape");
        }
        return v;
    }
    static void utf8(string& out, unsigned cp) {
        if (cp < 0x80) out += (char)cp;
        else if (cp < 0x800) { out += (char)(0xC0 | (cp >> 6)); out += (char)(0x80 | (cp & 0x3F)); }
        else if (cp < 0x10000) { out += (char)(0xE0 | (cp >> 12)); out += (char)(0x80 | ((cp >> 6) & 0x3F)); out += (char)(0x80 | (cp & 0x3F)); }
        else { out += (char)(0xF0 | (cp >> 18)); out += (char)(0x80 | ((cp >> 12) & 0x3F)); out += (char)(0x80 | ((cp >> 6) & 0x3F)); out += (char)(0x80 | (cp & 0x3F)); }
    }
    string str() {
        string out;
        i++; // the opening quote
        while (true) {
            if (i >= s.size()) fail("unterminated string");
            char c = s[i++];
            if (c == '"') return out;
            if (c != '\\') { out += c; continue; }
            if (i >= s.size()) fail("unterminated string");
            char e = s[i++];
            switch (e) {
                case 'n': out += '\n'; break;
                case 't': out += '\t'; break;
                case 'r': out += '\r'; break;
                case 'b': out += '\b'; break;
                case 'f': out += '\f'; break;
                case 'u': {
                    unsigned cp = hex4();
                    if (cp >= 0xD800 && cp <= 0xDBFF && s.compare(i, 2, "\\u") == 0) {
                        i += 2;
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (hex4() - 0xDC00);
                    }
                    utf8(out, cp);
                    break;
                }
                default: out += e; // \" \\ \/
            }
        }
    }
    Json value() {
        ws();
        if (i >= s.size()) fail("unexpected end");
        Json j;
        char c = s[i];
        if (c == '{' || c == '[') {
            bool object = c == '{';
            char close = object ? '}' : ']';
            j.kind = object ? Json::Object : Json::Array;
            i++;
            ws();
            if (at(close)) { i++; return j; }
            while (true) {
                if (object) {
                    ws();
                    if (!at('"')) fail("expected a key");
                    j.names.push_back(str());
                    ws();
                    if (!at(':')) fail("expected ':'");
                    i++;
                }
                j.items.push_back(value());
                ws();
                if (at(',')) { i++; continue; }
                if (at(close)) { i++; return j; }
                fail("expected ',' or a closing bracket");
            }
        }
        if (c == '"') { j.kind = Json::String; j.text = str(); return j; }
        if (eat("true")) { j.kind = Json::Bool; j.boolean = true; j.integer = 1; j.number = 1; return j; }
        if (eat("false")) { j.kind = Json::Bool; return j; }
        if (eat("null")) return j;
        size_t start = i;
        while (i < s.size() && ((s[i] >= '0' && s[i] <= '9') || s[i] == '-' || s[i] == '+' || s[i] == '.' || s[i] == 'e' || s[i] == 'E')) i++;
        if (i == start) fail("unexpected character");
        string token = s.substr(start, i - start);
        j.kind = Json::Number;
        j.number = strtod(token.c_str(), nullptr);
        j.whole = token.find_first_of(".eE") == string::npos;
        if (j.whole) j.integer = strtoll(token.c_str(), nullptr, 10);
        else if (j.number > -9.2e18 && j.number < 9.2e18) j.integer = (long long)j.number;
        return j;
    }
};

inline Json parse(const string& text) {
    Parser p(text);
    Json j = p.value();
    p.ws();
    if (p.i != text.size()) p.fail("unexpected trailing characters");
    return j;
}

inline void conv(const Json& j, int& out) { out = j.asInt(); }
inline void conv(const Json& j, long long& out) { out = j.asLong(); }
inline void conv(const Json& j, double& out) { out = j.asDouble(); }
inline void conv(const Json& j, bool& out) { out = j.asBool(); }
inline void conv(const Json& j, string& out) { out = j.asString(); }
inline void conv(const Json& j, Json& out) { out = j; }
inline void conv(const Json& j, optional<int>& out) { if (j.isNull()) out = nullopt; else out = j.asInt(); }`;

const CPP_CONV_TREE = String.raw`inline void conv(const Json& j, TreeNode*& out) {
    if (!j.isObject()) { out = nullptr; return; }
    out = new TreeNode(j["val"].asInt());
    conv(j["left"], out->left);
    conv(j["right"], out->right);
}`;

const CPP_CONV_REST = String.raw`inline void conv(const Json& j, map<int, vector<int>>& out) {
    out.clear();
    for (size_t k = 0; k < j.names.size(); k++) {
        vector<int>& to = out[atoi(j.names[k].c_str())];
        for (const Json& v : j.items[k].items) to.push_back(v.asInt());
    }
}
template <class T> void conv(const Json& j, vector<T>& out) {
    out.clear();
    for (const Json& item : j.items) {
        T v{};
        conv(item, v);
        out.push_back(std::move(v));
    }
}

} // namespace runner`;

const CPP_JSON_HELP = '// Json: j[i], j["key"], size(), has("key"), keys(), isNull(), isArray(), isObject(), asInt(), asLong(), asDouble(), asBool(), asString()';

function cppStarter(item) {
  const { params, returns } = dsaSignature(item);
  const names = idents(params, 'cpp');
  const out = [`// ${headline(item)}`];
  if (uses(params, 'tree')) out.push('// struct TreeNode { int val; TreeNode *left, *right; };');
  if (uses(params, 'json')) out.push(CPP_JSON_HELP);
  params.forEach((p, i) => { if (p.type === 'json') out.push(`// ${names[i]} is the parsed JSON, e.g. ${exampleText(p.example)}`); });
  out.push(
    `${cppType(returns)} solve(${params.map((p, i) => cppParam(p.type, names[i])).join(', ')}) {`,
    '    // Write your solution here',
    '    return 0;',
    '}',
    '',
  );
  return out.join('\n');
}

function cppHarness(item) {
  const { params } = dsaSignature(item);
  const before = [
    ...CPP_INCLUDES.map((h) => `#include <${h}>`), 'using namespace std;', '',
    CPP_TREE, '', CPP_JSON, '', CPP_PARSER, CPP_CONV_TREE, CPP_CONV_REST, '',
    // From here on the compiler counts the student's own lines.
    '#line 1 "solution.cpp"', '',
  ].join('\n');
  const main = [
    '',
    `// ${RUNNER_MARK}`,
    'int main() {',
    '    string input((istreambuf_iterator<char>(cin)), istreambuf_iterator<char>());',
    `    if (input.find_first_not_of(" \\t\\r\\n") == string::npos) { cout << ${q(NO_INPUT)} << endl; return 0; }`,
    '    try {',
    '        Json args = runner::parse(input);',
  ];
  const call = params.map((p, i) => {
    if (p.type === 'json') return `args[${q(p.name)}]`;
    main.push(`        ${cppType(p.type)} arg${i}{}; runner::conv(args[${q(p.name)}], arg${i});`);
    return `arg${i}`;
  });
  main.push(
    `        cout << solve(${call.join(', ')}) << endl;`,
    '    } catch (const exception& e) {',
    '        cerr << e.what() << endl;',
    '        return 1;',
    '    }',
    '    return 0;',
    '}',
    '',
  );
  return { before, after: main.join('\n') };
}

// ── Java ──

function javaType(type) {
  const { b, d } = parseType(type);
  if (b === 'graph') return 'Map<Integer, List<Integer>>';
  const base = { int: 'int', long: 'long', double: 'double', bool: 'boolean', string: 'String', 'int?': 'Integer', tree: 'TreeNode', json: 'Json' }[b];
  return base + '[]'.repeat(d);
}

// One line each: `before` shares the student's first line.
const JAVA_BEFORE = 'import java.util.*; import java.util.function.*; import java.util.stream.*; public class Main { '
  + 'static class TreeNode { int val; TreeNode left, right; TreeNode() {} TreeNode(int val) { this.val = val; } '
  + 'TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; } } ';

const JAVA_JSON_HELP = '// Json: get(i), get("key"), size(), has("key"), keys(), items(), isNull(), isArray(), isObject(), asInt(), asLong(), asDouble(), asBool(), asString()';

const JAVA_CONV_TREE = String.raw`    static TreeNode runnerTree(Json j) {
        if (!j.isObject()) return null;
        return new TreeNode(j.get("val").asInt(), runnerTree(j.get("left")), runnerTree(j.get("right")));
    }
`;

const JAVA_RUNNER = String.raw`    static Map<Integer, List<Integer>> runnerGraph(Json j) {
        Map<Integer, List<Integer>> out = new LinkedHashMap<>();
        for (String key : j.keys()) {
            List<Integer> to = new ArrayList<>();
            for (Json v : j.get(key).items()) to.add(v.asInt());
            out.put(Integer.parseInt(key), to);
        }
        return out;
    }

    /** A parsed JSON value. A missing index or key gives a null Json, so lookups can be chained. */
    static final class Json {
        static final int NULL = 0, BOOL = 1, NUMBER = 2, STRING = 3, ARRAY = 4, OBJECT = 5;
        static final Json NONE = new Json(NULL);
        final int kind;
        boolean bool;
        boolean whole;   // a number written without a fraction or exponent
        long integer;
        double number;
        String text = "";
        final List<Json> list = new ArrayList<>();
        final Map<String, Json> map = new LinkedHashMap<>();
        Json(int kind) { this.kind = kind; }

        boolean isNull() { return kind == NULL; }
        boolean isBool() { return kind == BOOL; }
        boolean isNumber() { return kind == NUMBER; }
        boolean isInt() { return kind == NUMBER && whole; }
        boolean isString() { return kind == STRING; }
        boolean isArray() { return kind == ARRAY; }
        boolean isObject() { return kind == OBJECT; }

        int asInt() { return (int) integer; }
        long asLong() { return integer; }
        double asDouble() { return number; }
        boolean asBool() { return kind == BOOL ? bool : integer != 0; }
        String asString() { return text; }

        int size() { return kind == OBJECT ? map.size() : list.size(); }
        Json get(int i) { return i >= 0 && i < list.size() ? list.get(i) : NONE; }
        Json get(String key) { Json v = map.get(key); return v == null ? NONE : v; }
        boolean has(String key) { return map.containsKey(key); }
        List<String> keys() { return new ArrayList<>(map.keySet()); }
        List<Json> items() { return kind == OBJECT ? new ArrayList<>(map.values()) : list; }
    }

    static final class RunnerParser {
        final String s;
        int i = 0;
        RunnerParser(String s) { this.s = s; }

        RuntimeException fail(String why) { return new RuntimeException("Bad test input at character " + i + ": " + why); }
        void ws() { while (i < s.length() && " \n\t\r".indexOf(s.charAt(i)) >= 0) i++; }
        boolean at(char c) { return i < s.length() && s.charAt(i) == c; }
        boolean eat(String word) {
            if (!s.startsWith(word, i)) return false;
            i += word.length();
            return true;
        }
        Json parse() {
            Json j = value();
            ws();
            if (i != s.length()) throw fail("unexpected trailing characters");
            return j;
        }
        String str() {
            StringBuilder out = new StringBuilder();
            i++; // the opening quote
            while (true) {
                if (i >= s.length()) throw fail("unterminated string");
                char c = s.charAt(i++);
                if (c == '"') return out.toString();
                if (c != '\\') { out.append(c); continue; }
                if (i >= s.length()) throw fail("unterminated string");
                char e = s.charAt(i++);
                switch (e) {
                    case 'n': out.append('\n'); break;
                    case 't': out.append('\t'); break;
                    case 'r': out.append('\r'); break;
                    case 'b': out.append('\b'); break;
                    case 'f': out.append('\f'); break;
                    case 'u':
                        if (i + 4 > s.length()) throw fail("bad \\u escape");
                        try { out.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); }
                        catch (NumberFormatException bad) { throw fail("bad \\u escape"); }
                        i += 4;
                        break;
                    default: out.append(e); // \" \\ \/
                }
            }
        }
        Json value() {
            ws();
            if (i >= s.length()) throw fail("unexpected end");
            char c = s.charAt(i);
            if (c == '{' || c == '[') {
                boolean object = c == '{';
                char close = object ? '}' : ']';
                Json j = new Json(object ? Json.OBJECT : Json.ARRAY);
                i++;
                ws();
                if (at(close)) { i++; return j; }
                while (true) {
                    String key = null;
                    if (object) {
                        ws();
                        if (!at('"')) throw fail("expected a key");
                        key = str();
                        ws();
                        if (!at(':')) throw fail("expected ':'");
                        i++;
                    }
                    Json v = value();
                    if (object) j.map.put(key, v); else j.list.add(v);
                    ws();
                    if (at(',')) { i++; continue; }
                    if (at(close)) { i++; return j; }
                    throw fail("expected ',' or a closing bracket");
                }
            }
            if (c == '"') { Json j = new Json(Json.STRING); j.text = str(); return j; }
            if (eat("true")) { Json j = new Json(Json.BOOL); j.bool = true; j.integer = 1; j.number = 1; return j; }
            if (eat("false")) return new Json(Json.BOOL);
            if (eat("null")) return new Json(Json.NULL);
            int start = i;
            while (i < s.length() && "0123456789+-.eE".indexOf(s.charAt(i)) >= 0) i++;
            if (i == start) throw fail("unexpected character");
            String token = s.substring(start, i);
            Json j = new Json(Json.NUMBER);
            try {
                j.number = Double.parseDouble(token);
                j.whole = token.indexOf('.') < 0 && token.indexOf('e') < 0 && token.indexOf('E') < 0;
                j.integer = (long) j.number;
                if (j.whole) { try { j.integer = Long.parseLong(token); } catch (NumberFormatException tooBig) { /* keep the rounded value */ } }
            } catch (NumberFormatException bad) {
                throw fail("bad number");
            }
            return j;
        }
    }
}`;

function javaClassLiteral(type) {
  return `${javaType(type)}.class`;
}

// Java's starter is class-body members only; the harness opens and closes Main around it.
function javaStarter(item) {
  const { params, returns } = dsaSignature(item);
  const names = idents(params, 'java');
  const out = [`// ${headline(item)}`];
  if (uses(params, 'tree')) out.push('// class TreeNode { int val; TreeNode left, right; }');
  if (uses(params, 'json')) out.push(JAVA_JSON_HELP);
  params.forEach((p, i) => { if (p.type === 'json') out.push(`// ${names[i]} is the parsed JSON, e.g. ${exampleText(p.example)}`); });
  out.push(
    `static ${javaType(returns)} solve(${params.map((p, i) => `${javaType(p.type)} ${names[i]}`).join(', ')}) {`,
    '    // Write your solution here',
    '    return 0;',
    '}',
    '',
  );
  return out.join('\n');
}

function javaHarness(item) {
  const { params } = dsaSignature(item);
  const call = params.map((p) => {
    const get = `args.get(${q(p.name)})`;
    if (p.type === 'json') return get;
    if (p.type === 'graph') return `runnerGraph(${get})`;
    return `(${javaType(p.type)}) runnerConv(${get}, ${javaClassLiteral(p.type)})`;
  });
  const after = [
    '',
    `    // ${RUNNER_MARK}`,
    '    public static void main(String[] cmd) throws Exception {',
    '        String input = new String(System.in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);',
    `        if (input.trim().isEmpty()) { System.out.println(${q(NO_INPUT)}); return; }`,
    '        Json args = new RunnerParser(input).parse();',
    `        System.out.println(solve(${call.join(', ')}));`,
    '    }',
    '',
    '    static Object runnerConv(Json j, Class<?> type) {',
    '        if (type == int.class) return j.asInt();',
    '        if (type == long.class) return j.asLong();',
    '        if (type == double.class) return j.asDouble();',
    '        if (type == boolean.class) return j.asBool();',
    '        if (type == Integer.class) return j.isNull() ? null : Integer.valueOf(j.asInt());',
    '        if (type == String.class) return j.asString();',
    '        if (type == TreeNode.class) return runnerTree(j);',
    '        if (type.isArray()) {',
    '            Class<?> item = type.getComponentType();',
    '            Object out = java.lang.reflect.Array.newInstance(item, j.size());',
    '            for (int i = 0; i < j.size(); i++) java.lang.reflect.Array.set(out, i, runnerConv(j.get(i), item));',
    '            return out;',
    '        }',
    '        return j;',
    '    }',
    '',
    JAVA_CONV_TREE,
    JAVA_RUNNER,
    '',
  ].join('\n');
  return { before: JAVA_BEFORE, after };
}

// ── public ──

const BUILDERS = { python: pythonStarter, javascript: javascriptStarter, cpp: cppStarter, java: javaStarter };
const HARNESSES = { python: pythonHarness, javascript: javascriptHarness, cpp: cppHarness, java: javaHarness };
const langKey = (lang) => (lang === 'c++' ? 'cpp' : lang === 'js' ? 'javascript' : lang);

/** The starter for one language (Python unless told otherwise): just what the student edits. */
export function dsaStarter(item, lang = 'python') {
  const build = BUILDERS[langKey(lang)];
  if (!build) throw new Error(`No starter for ${lang}`);
  return build(item);
}

/** { python, javascript, cpp, java } → starter code, as stored in the block's content. */
export function dsaStarters(item) {
  return Object.fromEntries(STARTER_LANGUAGES.map((lang) => [lang, dsaStarter(item, lang)]));
}

/** The hidden code around the student's text for one language: { before, after }. */
export function dsaHarness(item, lang = 'python') {
  const build = HARNESSES[langKey(lang)];
  if (!build) throw new Error(`No harness for ${lang}`);
  return build(item);
}

/** { python: { before, after }, ... } as stored in the block's content. */
export function dsaHarnesses(item) {
  return Object.fromEntries(STARTER_LANGUAGES.map((lang) => [lang, dsaHarness(item, lang)]));
}

/** The Python-only starter that notes made before the other languages were given. */
export function legacyPythonStarter(item) {
  const raw = item.params || [];
  const names = raw.map(pyIdent);
  const renamed = raw.some((p, i) => p !== names[i]);
  const lines = [
    `# ${item.title}: write solve(), then press Run to check it against the tests.`,
    '',
    `def solve(${names.join(', ')}):`,
    '    # Write your solution here',
    '    pass',
    '',
    '',
    '# --- runner: reads the test input from stdin, do not edit ---',
    'import json, sys',
    'args = json.loads(sys.stdin.read())',
  ];
  if (renamed) {
    const map = raw.map((p, i) => `${JSON.stringify(p)}: ${JSON.stringify(names[i])}`).join(', ');
    lines.push(`args = {{${map}}.get(k, k): v for k, v in args.items()}`);
  }
  lines.push("print(json.dumps(solve(**args), separators=(',', ':')))", '');
  return lines.join('\n');
}
