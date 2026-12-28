// จำกัดจำนวนครั้งต่อ IP ในหน่วยความจำของฟังก์ชัน (ช่วยได้บางส่วน ไม่ใช่การป้องกันเต็มรูปแบบ)
export function createLimiter(max, windowMs) {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) { hits.set(key, recent); return false; }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return true;
  };
}
