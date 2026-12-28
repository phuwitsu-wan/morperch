import { CATEGORIES } from './core.mjs';

const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '');
const RANK = { high: 3, medium: 2, low: 1 };
const catOf = (r) => (CATEGORIES.includes(r.category) ? r.category : 'unknown');

function count(values) {
  const m = new Map();
  for (const v of values) m.set(v, (m.get(v) || 0) + 1);
  return m;
}
// คืนค่าที่ได้คะแนนสูงสุดเพียงค่าเดียว ถ้าเสมอคืน null
function top(m) {
  const s = [...m.entries()].sort((a, b) => b[1] - a[1]);
  if (!s.length || (s[1] && s[1][1] === s[0][1])) return null;
  return s[0];
}
function mergeLists(rs, field) {
  const seen = new Set(), out = [];
  const lists = rs.map((r) => (Array.isArray(r[field]) ? r[field] : []));
  for (let i = 0; i < 8; i++) {
    for (const l of lists) {
      const v = l[i];
      if (typeof v === 'string' && v.trim() && !seen.has(norm(v))) { seen.add(norm(v)); out.push(v); }
    }
  }
  return out;
}

// raws = คำตอบ (JSON) ของผู้ช่วยที่ตอบได้, attempted = จำนวนผู้ช่วยที่ตั้งค่าไว้
export function combine(raws, attempted) {
  const answered = raws.length;
  const plants = raws.filter((r) => r && r.is_plant === true);
  if (plants.length * 2 <= answered) {
    return { merged: { is_plant: false }, agreement: { answered, attempted, agree: answered - plants.length } };
  }
  const topCat = top(count(plants.map(catOf)));
  const category = topCat ? topCat[0] : 'unknown';
  const group = topCat ? plants.filter((r) => catOf(r) === category) : [];
  const agree = group.length;

  const topKey = top(count(group.map((r) => r.problem_key).filter((k) => typeof k === 'string' && k)));
  const problem_key = topKey && topKey[1] >= 2 ? topKey[0] : null;

  let confidence = 'low';
  if (category !== 'unknown') {
    if (answered === 1) confidence = plants[0].confidence === 'low' ? 'low' : 'medium';
    else if (agree >= 2) confidence = group.filter((r) => r.confidence === 'high').length >= 2 ? 'high' : 'medium';
  }

  const pool = group.length ? group : plants;
  const ranked = [...pool].sort((a, b) => (RANK[b.confidence] || 0) - (RANK[a.confidence] || 0));
  const lead = ranked.find((r) => problem_key && r.problem_key === problem_key) || ranked[0];
  const crops = count(pool.map((r) => norm(r.crop)).filter(Boolean));
  const topCrop = top(crops);
  const crop = (topCrop && pool.find((r) => norm(r.crop) === topCrop[0])?.crop) || lead.crop;

  return {
    merged: {
      is_plant: true, crop, name: lead.name, category, confidence, problem_key,
      observed: mergeLists(pool, 'observed'), questions: mergeLists(pool, 'questions'),
      cultural: mergeLists(pool, 'cultural'), biological: mergeLists(pool, 'biological')
    },
    agreement: { answered, attempted, agree }
  };
}
