import test from 'node:test';
import assert from 'node:assert/strict';
import { combine } from '../lib/consensus.mjs';
import { finalize } from '../lib/core.mjs';
import mod from '../api/diagnose.mjs';

const A = { is_plant: true, crop: 'พริก', name: 'โรคแอนแทรคโนส', category: 'disease', confidence: 'high',
  problem_key: 'chili-anthracnose', observed: ['แผลยุบบนผล'], questions: [], cultural: ['เก็บผลเสียออกจากแปลง'], biological: [] };
const run = (raws, n = raws.length) => { const { merged, agreement } = combine(raws, n); return finalize(merged, '', agreement); };

test('เห็นตรงกัน 3 ตัว: มั่นใจสูง และแสดงสารที่มีเอกสาร', () => {
  const r = run([A, { ...A, observed: ['ผลเป็นแอ่งสีน้ำตาล'] }, A]);
  assert.equal(r.confidence, 'high');
  assert.equal(r.agreement.agree, 3);
  assert.ok(r.chemical);
  assert.equal(r.observed.length, 2);
});

test('ตรงกัน 2 จาก 3 โดยตัวที่ 3 เห็นต่าง ยังสูงได้ แต่บันทึกจำนวน', () => {
  const r = run([A, A, { ...A, category: 'pest', name: 'เพลี้ย', problem_key: null, confidence: 'medium' }]);
  assert.equal(r.confidence, 'high');
  assert.equal(r.agreement.agree, 2);
});

test('เห็นต่างกันหมด: ไม่มั่นใจ ไม่แสดงสาร', () => {
  const r = run([A, { ...A, category: 'pest', problem_key: null }, { ...A, category: 'nutrient', problem_key: null }]);
  assert.equal(r.confidence, 'low');
  assert.equal(r.chemical, null);
});

test('ตอบมาตัวเดียว: สูงสุดแค่ปานกลาง ไม่แสดงสาร', () => {
  const r = run([A], 3);
  assert.equal(r.confidence, 'medium');
  assert.equal(r.chemical, null);
  assert.equal(r.agreement.answered, 1);
});

test('ตรงกันแต่รหัสโรคไม่ตรงกัน: ไม่แสดงสาร', () => {
  const r = run([A, { ...A, problem_key: 'rose-black-spot' }, { ...A, problem_key: null }]);
  assert.equal(r.chemical, null);
});

test('ส่วนใหญ่บอกว่าไม่ใช่พืช', () => {
  assert.equal(run([{ is_plant: false }, { is_plant: false }, A]).is_plant, false);
  assert.equal(run([{ is_plant: false }, A]).is_plant, false);
});

test('ตรงกันแต่เป็นหมวดไม่ทราบ: ไม่สูง', () => {
  const U = { ...A, category: 'unknown', problem_key: null };
  assert.equal(run([U, U]).confidence, 'low');
});

// ---- ฟังก์ชัน API (จำลองผู้ให้บริการ) ----
const img = { mime: 'image/jpeg', data: 'aGVsbG8=' };
let ipn = 0;
const post = (body, ip = `10.0.0.${++ipn}`) => new Request('http://x/api/diagnose', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify(body) });
const geminiReply = (o) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
const chatReply = (o) => Response.json({ choices: [{ message: { content: '<think>…</think>```json\n' + JSON.stringify(o) + '\n```' } }] });
const ACCT = 'ab'.repeat(16);
const ENV = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];

function setup(env, route) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, env);
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), init }); return route(String(url)); };
  return seen;
}
const ALL = { GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q', CLOUDFLARE_API_TOKEN: 'c', CLOUDFLARE_ACCOUNT_ID: ACCT };
const real = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = real; });

test('API: ผู้ช่วย 3 ตัวตอบตรงกัน', async () => {
  const seen = setup(ALL, (u) => (u.includes('googleapis') ? geminiReply(A) : chatReply(A)));
  const res = await mod.fetch(post({ image: img, crop: 'พริก' }));
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.agreement.agree, 3);
  assert.equal(j.confidence, 'high');
  assert.ok(j.chemical);
  assert.equal(seen.length, 3);
  const cf = seen.find((s) => s.url.includes('cloudflare'));
  assert.ok(cf.url.endsWith(`accounts/${ACCT}/ai/v1/chat/completions`));
  assert.equal(cf.init.headers.authorization, 'Bearer c');
  assert.match(JSON.parse(cf.init.body).messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.equal(seen.find((s) => s.url.includes('googleapis')).init.headers['x-goog-api-key'], 'g');
});

test('API: ตัวหนึ่งล้ม อีกสองตัวยังตอบได้', async () => {
  setup(ALL, (u) => (u.includes('groq') ? new Response('x', { status: 500 }) : u.includes('googleapis') ? geminiReply(A) : chatReply(A)));
  const j = await (await mod.fetch(post({ image: img }))).json();
  assert.equal(j.agreement.answered, 2);
  assert.equal(j.agreement.attempted, 3);
  assert.deepEqual(j.agreement.failed, ['groq 500: x']);
});

test('API: ตั้งคีย์ตัวเดียวก็ใช้ได้ แต่ไม่เกินปานกลาง', async () => {
  setup({ GROQ_API_KEY: 'q' }, () => chatReply(A));
  const j = await (await mod.fetch(post({ image: img }))).json();
  assert.equal(j.confidence, 'medium');
  assert.equal(j.chemical, null);
});

test('API: ล้มทั้งหมด โควตาเต็มทั้งหมด ไม่มีคีย์ คำตอบเสีย', async () => {
  setup(ALL, () => new Response('no', { status: 404 }));
  const r1 = await mod.fetch(post({ image: img }));
  assert.equal(r1.status, 502);
  assert.match((await r1.json()).error, /gemini 404.*groq 404.*cloudflare 404/);
  setup(ALL, () => new Response('slow', { status: 429 }));
  assert.equal((await mod.fetch(post({ image: img }))).status, 429);
  setup({}, () => { throw new Error('ไม่ควรถูกเรียก'); });
  assert.equal((await mod.fetch(post({ image: img }))).status, 500);
  setup({ GROQ_API_KEY: 'q' }, () => Response.json({ choices: [{ message: { content: 'ขอโทษ ตอบไม่ได้' } }] }));
  const r4 = await mod.fetch(post({ image: img }));
  assert.equal(r4.status, 502);
  assert.match((await r4.json()).error, /groq bad-output/);
});

test('API: จำกัด 10 ครั้งต่อนาทีต่อ IP และตรวจเมธอด', async () => {
  setup({ GROQ_API_KEY: 'q' }, () => chatReply(A));
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await mod.fetch(post({ image: img }, '9.9.9.9'))).status);
  assert.deepEqual(codes, [...Array(10).fill(200), 429]);
  assert.equal((await mod.fetch(post({ image: img }, '8.8.8.8'))).status, 200);
  assert.equal((await mod.fetch(new Request('http://x/api/diagnose'))).status, 405);
  assert.equal((await mod.fetch(post({ image: { mime: 'text/html', data: 'aa' } }))).status, 400);
});

test('API: โมเดลแรกไม่พบ (404) ลองโมเดลถัดไปเอง และไม่ลองซ้ำเมื่อคีย์ผิด', async () => {
  const seen = setup({ GEMINI_API_KEY: ' g ', CLOUDFLARE_API_TOKEN: 'c', CLOUDFLARE_ACCOUNT_ID: ACCT }, (u) => {
    if (u.includes('3.5-flash-lite')) return new Response('{"error":"not found"}', { status: 404 });
    return u.includes('googleapis') ? geminiReply(A) : new Response('bad key', { status: 403 });
  });
  const j = await (await mod.fetch(post({ image: img }))).json();
  assert.equal(j.agreement.answered, 1);
  assert.deepEqual(seen.filter((s) => s.url.includes('googleapis')).map((s) => s.url.match(/models\/([^:]+):/)[1]), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.equal(seen.find((s) => s.url.includes('googleapis')).init.headers['x-goog-api-key'], 'g');
  assert.equal(seen.filter((s) => s.url.includes('cloudflare')).length, 1);
  assert.equal(j.agreement.failed[0], 'cloudflare 403 (คีย์หรือสิทธิ์ไม่ถูกต้อง)');
});

test('API: Cloudflare ลองโมเดลสำรองเมื่อได้ 400 หรือ 404', async () => {
  const seen = setup({ CLOUDFLARE_API_TOKEN: 'c', CLOUDFLARE_ACCOUNT_ID: ACCT }, (u) => {
    const n = seen.length;
    return n < 3 ? new Response('no model', { status: n === 1 ? 404 : 400 }) : chatReply(A);
  });
  const j = await (await mod.fetch(post({ image: img }))).json();
  assert.equal(j.agreement.answered, 1);
  assert.deepEqual(seen.map((s) => JSON.parse(s.init.body).model), ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.2-11b-vision-instruct']);
});

test('API: Account ID ผิดรูปแบบ (ใส่ token ผิดช่อง) ไม่เรียก Cloudflare และไม่เผยค่า', async () => {
  const tok = 'cfk_' + 'X9'.repeat(16);
  const seen = setup({ GROQ_API_KEY: 'q', CLOUDFLARE_API_TOKEN: ACCT, CLOUDFLARE_ACCOUNT_ID: tok }, () => chatReply(A));
  const j = await (await mod.fetch(post({ image: img }))).json();
  assert.equal(j.agreement.answered, 1);
  assert.equal(seen.some((s) => s.url.includes('cloudflare')), false);
  assert.match(j.agreement.failed[0], /^cloudflare ตั้งค่าผิด: CLOUDFLARE_ACCOUNT_ID/);
  assert.equal(JSON.stringify(j).includes(tok), false);
});

test('API: ข้อความผิดพลาดจากบริการที่มีคีย์ปนมา ถูกปิดบังก่อนส่งให้ผู้ใช้', async () => {
  setup({ GROQ_API_KEY: 'gsk_secretsecret12345' }, () => new Response('bad key gsk_secretsecret12345 given', { status: 418 }));
  const r = await mod.fetch(post({ image: img }));
  const text = await r.text();
  assert.equal(r.status, 502);
  assert.equal(text.includes('secretsecret'), false);
  assert.match(text, /groq 418: bad key \*\*\* given/);
});

test('API: Gemini 503 (คนใช้มาก) ข้ามไปโมเดลถัดไป', async () => {
  const seen = setup({ GEMINI_API_KEY: 'gkeygkeygkey' }, () => (seen.length === 1 ? new Response('{"error":{"code":503}}', { status: 503 }) : geminiReply(A)));
  const j = await (await mod.fetch(post({ image: img }))).json();
  assert.equal(j.agreement.answered, 1);
  assert.deepEqual(seen.map((s) => s.url.match(/models\/([^:]+):/)[1]), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
});
