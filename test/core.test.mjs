import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRequest, scrub, finalize, parseModelText, buildGeminiBody } from '../lib/core.mjs';

const img = { mime: 'image/jpeg', data: 'aGVsbG8=' };
const base = { is_plant: true, crop: 'พริก', name: 'โรคแอนแทรคโนส', category: 'disease', confidence: 'high',
  problem_key: 'chili-anthracnose', observed: ['แผลยุบบนผล'], questions: [], cultural: ['เก็บผลที่เป็นโรคออกจากแปลง'], biological: [] };

test('คำขอต้องมีภาพชนิดที่รองรับและไม่ใหญ่เกิน', () => {
  assert.equal(validateRequest({ image: img }).ok, true);
  assert.equal(validateRequest({}).ok, false);
  assert.equal(validateRequest({ image: { mime: 'text/html', data: 'aaaa' } }).ok, false);
  assert.equal(validateRequest({ image: { mime: 'image/jpeg', data: 'a'.repeat(5_000_000) } }).ok, false);
  assert.equal(validateRequest({ image: img, crop: 'x'.repeat(500) }).value.crop.length, 60);
});

test('ตัดข้อความจาก AI ที่มีชื่อสารหรืออัตราใช้', () => {
  const kept = scrub(['ตัดใบที่เป็นโรคไปทำลาย', 'พ่นแมนโคเซบ', 'ใช้ 20 มล. ต่อน้ำ 20 ลิตร', 'spray imidacloprid', 'ฉีดอะบาเมกติน', 'เว้นระยะปลูกให้อากาศถ่ายเท', 5, null]);
  assert.deepEqual(kept, ['ตัดใบที่เป็นโรคไปทำลาย', 'เว้นระยะปลูกให้อากาศถ่ายเท']);
});

test('แสดงสารเมื่อมั่นใจสูง รหัสตรง และพืชตรง', () => {
  const r = finalize(base, 'พริกขี้หนู');
  assert.equal(r.chemical.items.length > 0, true);
  assert.match(r.chemical.source.url, /^https:\/\/www\.doa\.go\.th\//);
});

test('ไม่แสดงสารเมื่อไม่มั่นใจ พืชไม่ตรง หรือรหัสไม่รู้จัก', () => {
  assert.equal(finalize({ ...base, confidence: 'medium' }, '').chemical, null);
  assert.equal(finalize({ ...base, crop: 'มะม่วง' }, '').chemical, null);
  assert.equal(finalize(base, 'ทุเรียน').chemical, null);
  assert.equal(finalize({ ...base, problem_key: 'xxx' }, '').chemical, null);
});

test('ภาพที่ไม่ใช่พืช และค่าแปลกจาก AI', () => {
  assert.equal(finalize({ is_plant: false }, '').is_plant, false);
  const r = finalize({ is_plant: true, confidence: 'สูงมาก', category: 'zzz' }, '');
  assert.equal(r.confidence, 'low');
  assert.equal(r.category, 'unknown');
  assert.equal(r.chemical, null);
});

test('อ่าน JSON ได้แม้มีรั้วโค้ด', () => {
  assert.equal(parseModelText('```json\n{"a":1}\n```').a, 1);
  assert.throws(() => parseModelText('ไม่ใช่ json'));
  assert.equal(parseModelText('<think>ลองคิด {x}</think>ผลคือ {"a":2} จบ').a, 2);
});

test('คำขอ Gemini มีภาพและคำตอบเพิ่มเติม', () => {
  const body = buildGeminiBody({ image: img, crop: 'พริก', answers: 'ใบล่างเหลืองก่อน' });
  const parts = body.contents[0].parts;
  assert.equal(parts.at(-1).inline_data.mime_type, 'image/jpeg');
  assert.match(parts[0].text, /ใบล่างเหลืองก่อน/);
});

test('ชื่ออาการขาดกำมะถันไม่ถูกตัด และผักกาดหอมไม่ได้รายการของผักกาด', () => {
  assert.equal(finalize({ ...base, name: 'ขาดธาตุกำมะถัน' }, '').name, 'ขาดธาตุกำมะถัน');
  const r = finalize({ ...base, crop: 'ผักกาดหอม', problem_key: 'crucifer-downy-mildew' }, '');
  assert.equal(r.chemical, null);
});
