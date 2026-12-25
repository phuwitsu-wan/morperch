import { validateRequest, buildGeminiBody, parseModelText, finalize } from '../../lib/core.mjs';

const fail = (status, error) => Response.json({ error }, { status });

export default async function handler(req) {
  if (req.method !== 'POST') return fail(405, 'ใช้ได้เฉพาะการส่งภาพ');
  const key = process.env.GEMINI_API_KEY;
  if (!key) return fail(500, 'ผู้ดูแลยังไม่ได้ตั้งค่า GEMINI_API_KEY');

  let body;
  try { body = await req.json(); } catch { return fail(400, 'อ่านข้อมูลไม่ได้ ลองใหม่'); }
  const checked = validateRequest(body);
  if (!checked.ok) return fail(400, checked.error);

  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(buildGeminiBody(checked.value)),
      signal: AbortSignal.timeout(50_000)
    });
  } catch { return fail(504, 'ใช้เวลานานเกินไป ตรวจสัญญาณแล้วลองใหม่'); }

  if (res.status === 429) return fail(429, 'โควตาฟรีเต็มแล้ว ลองใหม่ภายหลัง');
  if (!res.ok) {
    console.error('Gemini', res.status, (await res.text()).slice(0, 500));
    return fail(502, 'ระบบตรวจภาพขัดข้อง ลองใหม่ภายหลัง');
  }
  try {
    const data = await res.json();
    const out = data.candidates[0].content.parts.filter((p) => !p.thought).map((p) => p.text || '').join('');
    return Response.json(finalize(parseModelText(out), checked.value.crop));
  } catch { return fail(502, 'อ่านผลตรวจไม่ได้ ลองถ่ายภาพใหม่'); }
}

export const config = {
  path: '/api/diagnose',
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};
