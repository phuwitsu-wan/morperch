import { validateRequest, parseModelText, finalize } from '../lib/core.mjs';
import { combine } from '../lib/consensus.mjs';
import { configuredProviders, ProviderError } from '../lib/providers.mjs';
import { createLimiter } from '../lib/limit.mjs';

const allow = createLimiter(10, 60_000);
const fail = (status, error) => Response.json({ error }, { status });
const HINT = { 401: 'คีย์ไม่ถูกต้อง', 403: 'คีย์หรือสิทธิ์ไม่ถูกต้อง', 404: 'ไม่พบโมเดลหรือที่อยู่', 429: 'โควตาเต็ม', 503: 'ผู้ให้บริการกำลังมีผู้ใช้มาก', 402: 'ต้องเติมเครดิต' };
const label = (e) => `${e.id} ${e.status}${HINT[e.status] ? ` (${HINT[e.status]})` : e.detail ? `: ${e.detail.slice(0, 90)}` : ''}`;
const doFetch = (...a) => globalThis.fetch(...a);

async function handle(req) {
  if (req.method !== 'POST') return fail(405, 'ใช้ได้เฉพาะการส่งภาพ');
  const providers = configuredProviders(process.env);
  if (!providers.length) return fail(500, 'ผู้ดูแลยังไม่ได้ตั้งค่าคีย์ AI');

  const ip = (req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || 'unknown').split(',')[0].trim();
  if (!allow(ip)) return fail(429, 'ใช้ถี่เกินไป รอหนึ่งนาทีแล้วลองใหม่');

  let body;
  try { body = await req.json(); } catch { return fail(400, 'อ่านข้อมูลไม่ได้ ลองใหม่'); }
  const checked = validateRequest(body);
  if (!checked.ok) return fail(400, checked.error);

  const settled = await Promise.allSettled(providers.map(async (p) => {
    try { return parseModelText(await p.run(checked.value, doFetch)); }
    catch (e) { throw e instanceof ProviderError ? e : new ProviderError(p.id, 'bad-output', String(e?.message)); }
  }));
  const ok = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
  const failed = settled.filter((s) => s.status === 'rejected').map((s) => s.reason);

  if (!ok.length) {
    if (failed.every((e) => e.status === 429)) return fail(429, 'โควตาฟรีเต็มแล้ว ลองใหม่ภายหลัง');
    return fail(502, `ระบบตรวจภาพขัดข้อง (${failed.map(label).join(', ')})`);
  }
  const { merged, agreement } = combine(ok, providers.length);
  agreement.failed = failed.map(label);
  return Response.json(finalize(merged, checked.value.crop, agreement));
}

export default { fetch: handle };
