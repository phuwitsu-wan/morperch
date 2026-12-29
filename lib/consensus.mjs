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

const LV = { high: 3, medium: 2, low: 1 };
const sci = (r) => norm(r.insect?.scientific).replace(/[^a-z]/g, '');
const genus = (r) => String(r.insect?.scientific ?? '').trim().toLowerCase().split(/\s+/)[0].replace(/[^a-z]/g, '');

// รวมผลแมลงจากหลายผู้ช่วย: ตรงกันระดับชนิด > ตรงกันระดับสกุล > เห็นไม่ตรงกัน
function combineInsect(raws) {
  const withInsect = raws.filter((r) => r?.insect && typeof r.insect === 'object' && (r.insect.name_th || r.insect.scientific));
  if (withInsect.length * 2 <= raws.length) return null;
  const best = (g) => [...g].sort((a, b) => (LV[b.insect.confidence] || 0) - (LV[a.insect.confidence] || 0))[0];
  let group = [], rank = null, lead;
  const sp = top(count(withInsect.map(sci).filter(Boolean)));
  if (sp && sp[1] >= 2) { group = withInsect.filter((r) => sci(r) === sp[0]); lead = best(group); rank = lead.insect.rank; }
  else {
    const ge = top(count(withInsect.map(genus).filter(Boolean)));
    if (ge && ge[1] >= 2) { group = withInsect.filter((r) => genus(r) === ge[0]); lead = best(group); rank = 'genus'; }
  }
  const agree = group.length;
  const pool = agree ? group : withInsect;
  lead = lead || best(withInsect);
  let confidence = 'low';
  const speciesAgreed = sp?.[1] >= 2;
  // ตรงกันแค่ระดับสกุลเพราะชนิดเห็นไม่ตรงกัน จึงไม่ให้สูงกว่าปานกลาง
  if (agree >= 2) confidence = speciesAgreed && group.filter((r) => r.insect.confidence === 'high').length >= 2 ? 'high' : 'medium';
  else if (raws.length === 1) confidence = lead.insect.confidence === 'low' ? 'low' : 'medium';
  const role = top(count(pool.map((r) => r.insect.role).filter((v) => v && v !== 'unknown')));
  const scientific = agree >= 2 && rank === 'genus' && sp?.[1] !== agree ? (genus(lead) ? genus(lead)[0].toUpperCase() + genus(lead).slice(1) : '') : lead.insect.scientific;
  return {
    name_th: lead.insect.name_th, scientific, rank: agree ? rank || 'family' : 'family',
    stage: lead.insect.stage, role: role && (role[1] >= 2 || pool.length === 1) ? role[0] : 'unknown',
    confidence, signs: mergeLists(pool.map((r) => ({ s: r.insect.signs })), 's'), agree
  };
}

// raws = คำตอบ (JSON) ของผู้ช่วยที่ตอบได้, attempted = จำนวนผู้ช่วยที่ตั้งค่าไว้
export function combine(raws, attempted) {
  const answered = raws.length;
  const plants = raws.filter((r) => r && r.is_plant === true);
  const insect = combineInsect(raws);
  if (plants.length * 2 <= answered) {
    if (insect) {
      const pool = raws.filter((r) => r?.insect);
      return { merged: { is_plant: false, insect, cultural: mergeLists(pool, 'cultural'), biological: mergeLists(pool, 'biological') },
        agreement: { answered, attempted, agree: insect.agree || 1 } };
    }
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
      cultural: mergeLists(pool, 'cultural'), biological: mergeLists(pool, 'biological'), insect
    },
    agreement: { answered, attempted, agree }
  };
}
