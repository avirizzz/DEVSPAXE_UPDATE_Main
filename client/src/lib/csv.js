// CSV for the dataset block: parse (quotes, embedded commas/newlines,
// comma / semicolon / tab), then profile each column the way pandas would
// see it — type, missing values, spread, a small histogram.

const MISSING = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '-', '?']);
export const isMissing = (v) => v == null || MISSING.has(String(v).trim().toLowerCase());

function detectDelimiter(text) {
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
  const counts = [',', ';', '\t', '|'].map((d) => [d, firstLine.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

/** → { header: string[], rows: string[][], delimiter } */
export function parseCSV(text, { maxRows = Infinity } = {}) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(src);
  const records = [];
  let field = '';
  let record = [];
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) { record.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      record.push(field); field = '';
      if (record.length > 1 || record[0] !== '') records.push(record);
      record = [];
      if (records.length > maxRows) break;
    } else field += c;
  }
  if (field !== '' || record.length) { record.push(field); records.push(record); }
  const [header = [], ...rows] = records;
  const width = header.length;
  return {
    header: header.map((h, i) => h.trim() || `column_${i + 1}`),
    rows: rows.map((r) => (r.length === width ? r : r.length > width ? r.slice(0, width) : [...r, ...Array(width - r.length).fill('')])),
    delimiter,
  };
}

const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const INT = /^[-+]?\d+$/;
const BOOL = new Set(['true', 'false', 'yes', 'no']);
const DATE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$|^\d{1,2}\/\d{1,2}\/\d{2,4}$/;

function typeOf(values) {
  if (!values.length) return 'empty';
  if (values.every((v) => INT.test(v))) return 'integer';
  if (values.every((v) => NUM.test(v.replace(/,/g, '')))) return 'decimal';
  if (values.every((v) => BOOL.has(v.toLowerCase()))) return 'boolean';
  if (values.every((v) => DATE.test(v))) return 'date';
  return 'text';
}

function histogram(nums, bins = 12) {
  let min = Infinity, max = -Infinity;
  for (const n of nums) { if (n < min) min = n; if (n > max) max = n; }
  const counts = Array(bins).fill(0);
  const span = max - min || 1;
  for (const n of nums) counts[Math.min(bins - 1, Math.floor(((n - min) / span) * bins))]++;
  return { counts, min, max };
}

/** One entry per column: { name, type, missing, unique, numeric?: {min,max,mean,std,hist}, top?: [[value,count]] } */
export function profileColumns(header, rows) {
  return header.map((name, c) => {
    const present = [];
    let missing = 0;
    for (const r of rows) { const v = r[c]; if (isMissing(v)) missing++; else present.push(String(v).trim()); }
    const type = typeOf(present);
    const unique = new Set(present).size;
    const col = { name, type, missing, unique, count: rows.length };
    if (type === 'integer' || type === 'decimal') {
      const nums = present.map((v) => Number(v.replace(/,/g, '')));
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      const std = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, nums.length - 1));
      const h = histogram(nums);
      col.numeric = { min: h.min, max: h.max, mean, std, hist: h.counts };
    } else {
      const freq = new Map();
      for (const v of present) freq.set(v, (freq.get(v) || 0) + 1);
      col.top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    }
    return col;
  });
}

// ── made-up sample data, so there's something to practise on straight away ──

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const toCSV = (header, rows) => [header.join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n';

export const SAMPLE_DATASETS = [
  {
    id: 'study',
    name: 'study_habits.csv',
    label: 'Study habits → exam score',
    hint: 'regression & classification',
    make() {
      const r = rng(7);
      const rows = [];
      for (let i = 0; i < 200; i++) {
        const hours = round(Math.max(0, 1 + r() * 9 + gauss(r) * 0.6));
        const sleep = round(Math.min(10, Math.max(4, 7 + gauss(r) * 1.1)));
        const attendance = Math.round(Math.min(100, Math.max(40, 80 + gauss(r) * 12)));
        const subject = ['math', 'physics', 'cs', 'biology'][Math.floor(r() * 4)];
        const score = Math.round(Math.min(100, Math.max(0, 22 + hours * 5.2 + (sleep - 7) * 2.5 + (attendance - 80) * 0.35 + gauss(r) * 7)));
        rows.push([i + 1, subject, hours, r() < 0.04 ? '' : sleep, attendance, score, score >= 60 ? 'yes' : 'no']);
      }
      return toCSV(['student_id', 'subject', 'hours_studied', 'sleep_hours', 'attendance_pct', 'exam_score', 'passed'], rows);
    },
  },
  {
    id: 'houses',
    name: 'house_prices.csv',
    label: 'House prices',
    hint: 'regression with mixed columns',
    make() {
      const r = rng(42);
      const rows = [];
      for (let i = 0; i < 250; i++) {
        const city = ['Riverton', 'Lakeside', 'Hillview'][Math.floor(r() * 3)];
        const area = Math.round(600 + r() * 2400);
        const bedrooms = Math.max(1, Math.min(6, Math.round(area / 550 + gauss(r) * 0.6)));
        const age = Math.round(r() * 60);
        const base = { Riverton: 180, Lakeside: 240, Hillview: 150 }[city];
        const price = Math.round((base * area + bedrooms * 9000 - age * 1100 + gauss(r) * 25000) / 1000) * 1000;
        rows.push([city, area, bedrooms, r() < 0.05 ? '' : age, r() < 0.3 ? 'yes' : 'no', price]);
      }
      return toCSV(['city', 'area_sqft', 'bedrooms', 'age_years', 'garage', 'price'], rows);
    },
  },
  {
    id: 'clusters',
    name: 'customer_clusters.csv',
    label: 'Customer spending',
    hint: 'clustering (k-means)',
    make() {
      const r = rng(3);
      const centres = [[25, 20], [45, 70], [65, 35]];
      const rows = [];
      for (let i = 0; i < 180; i++) {
        const [a, s] = centres[i % 3];
        rows.push([i + 1, Math.round(a + gauss(r) * 6), Math.round(Math.max(1, s + gauss(r) * 9)), Math.round(Math.max(0, 8 + gauss(r) * 4))]);
      }
      return toCSV(['customer_id', 'age', 'spending_score', 'visits_per_month'], rows);
    },
  },
];
