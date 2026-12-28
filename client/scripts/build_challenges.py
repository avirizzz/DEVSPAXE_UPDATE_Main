#!/usr/bin/env python3
"""Build the Daily Challenges data from the CSVs in /data.

    python3 -I client/scripts/build_challenges.py

Writes client/src/data/challenges/dsa.json and sysdesign.json (loaded lazily).

DSA: data/questions_dataset.csv, minus the ids in dsa_excluded.json. No pattern tags
there, so each problem is classified by keywords (title weighs more than the
description), with LeetCode topic tags (data/leetcode_questions.csv) used when a
title matches. Order = the roadmap: rounds of 5 problems per pattern, in pattern order,
each pattern climbing Easy -> Medium -> Hard across rounds.

System design: data/Software Questions.csv (question + answer + category). Each
becomes a 4-option MCQ: the right answer plus 3 answers to other questions,
preferring the same category. Deterministic (seeded), so rebuilds are stable.
"""
import csv, json, os, random, re, sys
from collections import Counter, defaultdict

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DATA = os.path.join(ROOT, 'data')
OUT = os.path.join(ROOT, 'client', 'src', 'data', 'challenges')
csv.field_size_limit(10**9)

# Roadmap order. Each pattern: (name, title keywords, description keywords, leetcode tags)
PATTERNS = [
    ('Arrays & Hashing', ['array', 'duplicate', 'anagram', 'frequency', 'hash', 'element', 'majority', 'contains', 'rotate', 'product', 'missing', 'prefix sum', 'range sum', 'count'],
     ['hash map', 'hashmap', 'dictionary', 'frequency', 'prefix sum', 'array'], ['Array', 'Hash Table', 'Prefix Sum', 'Counting']),
    ('Strings', ['string', 'palindrome', 'substring', 'word', 'character', 'vowel', 'reverse', 'parenthes'],
     ['string', 'characters', 'substring', 'palindrome'], ['String']),
    ('Two Pointers', ['two sum', 'three sum', '3sum', 'pair', 'container', 'trap', 'merge sorted', 'two pointer'],
     ['two pointers', 'pair of', 'sorted array'], ['Two Pointers']),
    ('Sliding Window', ['window', 'subarray', 'longest substring', 'consecutive'],
     ['sliding window', 'contiguous', 'subarray', 'window of size'], ['Sliding Window']),
    ('Stack & Queue', ['stack', 'queue', 'parenthes', 'bracket', 'monotonic', 'next greater', 'deque'],
     ['stack', 'queue', 'push', 'pop', 'brackets'], ['Stack', 'Queue', 'Monotonic Stack']),
    ('Binary Search', ['binary search', 'search', 'sorted', 'peak', 'insert position', 'kth smallest', 'sqrt', 'existence', 'exists', 'rotated'],
     ['binary search', 'o(log n)', 'sorted in ascending', 'sorted array'], ['Binary Search']),
    ('Linked List', ['linked', 'list node', 'cycle in list', 'reorder list'],
     ['linked list', 'head of', 'next pointer'], ['Linked List']),
    ('Trees', ['tree', 'binary tree', 'bst', 'node', 'depth', 'ancestor', 'leaf', 'subtree', 'path sum', 'level order', 'inorder', 'preorder', 'postorder'],
     ['binary tree', 'root', 'leaf', 'subtree', 'bst', 'binary search tree'], ['Tree', 'Binary Tree', 'Binary Search Tree', 'Depth-First Search', 'Breadth-First Search']),
    ('Advanced Trees', ['avl', 'red black', 'red-black', 'segment tree', 'fenwick', 'range query', 'range update', 'interval tree', 'b tree', 'b-tree', 'splay'],
     ['avl', 'red-black', 'segment tree', 'fenwick', 'binary indexed'], ['Segment Tree', 'Binary Indexed Tree', 'Ordered Set']),
    ('Tries', ['trie', 'prefix tree', 'word search', 'autocomplete'], ['trie', 'prefix tree'], ['Trie']),
    ('Heap / Priority Queue', ['heap', 'kth largest', 'k closest', 'median', 'priority', 'top k', 'merge k'],
     ['heap', 'priority queue', 'k largest', 'k smallest'], ['Heap (Priority Queue)']),
    ('Backtracking', ['permutation', 'combination', 'subset', 'n queens', 'n-queens', 'sudoku', 'backtrack', 'generate'],
     ['all possible', 'backtracking', 'every combination', 'all permutations'], ['Backtracking']),
    ('Graphs', ['graph', 'island', 'cycle', 'connected', 'component', 'bfs', 'dfs', 'grid', 'flood', 'bipartite', 'clone', 'course', 'province'],
     ['graph', 'edges', 'vertices', 'adjacency', 'grid', 'neighbors'], ['Graph', 'Union Find', 'Matrix']),
    ('Advanced Graphs', ['shortest path', 'dijkstra', 'bellman', 'floyd', 'minimum spanning', 'mst', 'topological', 'network delay', 'cheapest', 'connect all points', 'kruskal', 'prim'],
     ['shortest path', 'weighted', 'spanning tree', 'topological', 'dijkstra'], ['Shortest Path', 'Minimum Spanning Tree', 'Topological Sort']),
    ('1-D Dynamic Programming', ['climbing', 'stairs', 'house robber', 'coin', 'decode', 'jump', 'fibonacci', 'partition', 'word break', 'longest increasing'],
     ['dynamic programming', 'number of ways', 'minimum number of', 'dp'], ['Dynamic Programming', 'Memoization']),
    ('2-D Dynamic Programming', ['unique paths', 'edit distance', 'longest common', 'knapsack', 'matrix chain', 'merge stones', 'distinct subsequences', 'interleaving', 'regular expression', 'wildcard'],
     ['2d dp', 'two strings', 'grid paths', 'subsequence'], []),
    ('Greedy', ['greedy', 'gas station', 'jump game', 'maximum subarray', 'hand of straights', 'minimum cost', 'schedule'],
     ['greedy', 'locally optimal'], ['Greedy']),
    ('Intervals', ['interval', 'meeting', 'overlap', 'merge intervals', 'insert interval'], ['intervals', 'overlapping', 'start and end'], ['Line Sweep']),
    ('Math & Geometry', ['math', 'power', 'prime', 'gcd', 'lcm', 'factorial', 'digit', 'matrix', 'spiral', 'point', 'geometry', 'angle', 'sqrt'],
     ['integer n', 'modulo', 'prime', 'digits'], ['Math', 'Geometry', 'Number Theory']),
    ('Bit Manipulation', ['xor', 'bit', 'binary representation', 'single number', 'hamming', 'power of two'], ['bitwise', 'xor', 'bits'], ['Bit Manipulation']),
]
NAMES = [p[0] for p in PATTERNS]
DIFF = {'Easy': 0, 'Medium': 1, 'Hard': 2}
BLOCK = 5  # problems per pattern per round
ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII']


def norm(s):
    return re.sub(r'[^a-z0-9]', '', s.lower())


def words(s):
    return ' ' + re.sub(r'[^a-z0-9]+', ' ', s.lower()) + ' '


def classify(title, desc, tags):
    t, d = words(title), words(desc)
    score = Counter()
    for name, tk, dk, lt in PATTERNS:
        for k in tk:
            if f' {k} ' in t or (len(k) > 4 and k in t):
                score[name] += 3 + len(k.split())  # multi-word title hits are strong signals
        for k in dk:
            if k in d:
                score[name] += 1
        for tag in lt:
            if tag in tags:
                score[name] += 2
    if not score:
        return 'Arrays & Hashing'
    best = max(score.values())
    # ties go to the more specific (later) pattern
    return [n for n in NAMES if score[n] == best][-1]


def load_lc_tags():
    tags = {}
    with open(os.path.join(DATA, 'leetcode_questions.csv'), newline='', encoding='utf-8') as h:
        for r in csv.DictReader(h):
            tags[norm(r['title'])] = [x.strip() for x in r['topicTags'].split(',') if x.strip()]
    return tags


def j(s, default):
    try:
        return json.loads(s)
    except Exception:
        return default


def build_dsa():
    lc = load_lc_tags()
    # Patterns chosen by the app's model (server/scripts/classify-challenges.js); keywords are the fallback.
    ai_path = os.path.join(os.path.dirname(__file__), 'dsa_patterns.json')
    ai = json.load(open(ai_path)) if os.path.exists(ai_path) else {}
    # Left out: their statements overlap closely with third-party problem text.
    with open(os.path.join(os.path.dirname(__file__), 'dsa_excluded.json')) as h:
        excluded = set(json.load(h))
    seen, items, titles = {}, [], {}
    with open(os.path.join(DATA, 'questions_dataset.csv'), newline='', encoding='utf-8') as h:
        rows = list(csv.DictReader(h))
    for r in rows:
        tests = j(r['test_cases'], [])
        tests = [{'in': x.get('input', {}), 'out': x.get('expected_output', x.get('output'))} for x in tests if isinstance(x, dict) and isinstance(x.get('input'), dict)]
        if not tests:
            continue
        key = norm(r['title']) + '|' + norm(r['description'])
        if key in seen:  # an exact copy (same title and statement): keep one
            continue
        seen[key] = True
        same = titles[norm(r['title'])] = titles.get(norm(r['title']), 0) + 1
        diff = r['difficulty_level'] if r['difficulty_level'] in DIFF else 'Medium'
        tags = lc.get(norm(r['title']), [])
        examples = [{'in': x.get('input', {}), 'out': x.get('output', x.get('expected_output'))} for x in j(r['examples'], []) if isinstance(x, dict)]
        items.append({
            'id': f"dsa-{r['id']}",
            'title': r['title'].strip() + (f' ({ROMAN[same - 1]})' if same > 1 else ''),
            'difficulty': diff,
            'pattern': ai.get(f"dsa-{r['id']}") if ai.get(f"dsa-{r['id']}") in NAMES else classify(r['title'], r['description'], tags),
            'description': r['description'].strip(),
            'examples': examples[:3],
            'constraints': [c for c in j(r['constraints'], []) if isinstance(c, str)],
            'params': list(tests[0]['in'].keys()),
            'tests': tests[:12],
        })
    items = [x for x in items if x['id'] not in excluded]
    # The roadmap: within a pattern, Easy -> Medium -> Hard (shorter statements first).
    # Walk the patterns in order, taking a block of BLOCK from each, round after round:
    # round 1 = the easiest few of every pattern, later rounds climb in difficulty.
    by_p = {n: sorted([x for x in items if x['pattern'] == n], key=lambda x: (DIFF[x['difficulty']], len(x['description']))) for n in NAMES}
    ordered, rnd = [], 0
    while any(by_p.values()):
        rnd += 1
        for n in NAMES:
            take, by_p[n] = by_p[n][:BLOCK], by_p[n][BLOCK:]
            for x in take:
                x['round'] = rnd
            ordered += take
    for i, x in enumerate(ordered):
        x['order'] = i
    return ordered


def build_sys():
    path = os.path.join(DATA, 'Software Questions.csv')
    raw = open(path, 'rb').read()
    try:
        text = raw.decode('utf-8')
    except UnicodeDecodeError:
        text = raw.decode('cp1252')
    rows, seen = [], set()
    for r in csv.DictReader(text.splitlines()):
        q, a = r['Question'].strip(), r['Answer'].strip()
        if not q or not a or norm(q) in seen:
            continue
        seen.add(norm(q))
        cat = r['Category'].strip().replace('General Program', 'General Programming').replace('General Programmingming', 'General Programming')
        rows.append({'q': q, 'a': a, 'cat': cat, 'diff': r['Difficulty'].strip() or 'Medium', 'n': r['Question Number']})
    by_cat = defaultdict(list)
    for x in rows:
        by_cat[x['cat']].append(x)
    rng = random.Random(7)
    out = []
    for x in rows:
        pool = [y['a'] for y in by_cat[x['cat']] if y is not x and norm(y['a']) != norm(x['a'])]
        rng.shuffle(pool)
        if len(pool) < 3:
            extra = [y['a'] for y in rows if y['cat'] != x['cat'] and norm(y['a']) != norm(x['a'])]
            rng.shuffle(extra)
            pool += extra
        options = [x['a']] + pool[:3]
        rng.shuffle(options)
        out.append({'id': f"sys-{x['n']}", 'question': x['q'], 'category': x['cat'], 'difficulty': x['diff'],
                    'options': options, 'answer': options.index(x['a']), 'explanation': x['a']})
    # System Design first, then round-robin through the other categories so days vary.
    cats = sorted(by_cat, key=lambda c: (c != 'System Design', -len(by_cat[c]), c))
    queues = {c: [o for o in out if o['category'] == c] for c in cats}
    ordered = []
    while any(queues.values()):
        for c in cats:
            if queues[c]:
                ordered.append(queues[c].pop(0))
    for i, x in enumerate(ordered):
        x['order'] = i
    return ordered


def main():
    os.makedirs(OUT, exist_ok=True)
    dsa, sysq = build_dsa(), build_sys()
    for name, data in (('dsa.json', dsa), ('sysdesign.json', sysq)):
        with open(os.path.join(OUT, name), 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    if '-v' in sys.argv:
        c = Counter((x['pattern'], x['difficulty']) for x in dsa)
        for n in NAMES:
            print(f"{n:26} E{c[(n,'Easy')]:3} M{c[(n,'Medium')]:3} H{c[(n,'Hard')]:3}")
    print(f'dsa {len(dsa)}  sysdesign {len(sysq)}  ->', OUT)


if __name__ == '__main__':
    main()
