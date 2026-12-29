const $ = (id) => document.getElementById(id);
const KEY = 'bai-history';
let image = null, thumb = '', crop = '';

function show(id) {
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id;
  window.scrollTo(0, 0);
}
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const save = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 20))); } catch { /* เครื่องไม่ให้เก็บ */ } };

async function shrink(file, max, quality) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

async function pick(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  crop = $('crop').value.trim();
  $('status').textContent = '';
  try {
    const full = await shrink(file, 1600, 0.85);
    thumb = await shrink(file, 480, 0.7);
    image = { mime: 'image/jpeg', data: full.split(',')[1] };
    $('photo').src = full;
    $('check').hidden = false;
  } catch {
    image = null; thumb = '';
    $('photo').removeAttribute('src');
    $('check').hidden = true;
    $('status').textContent = 'เปิดภาพนี้ไม่ได้ ลองภาพ JPG หรือ PNG';
  }
  show('preview');
}

async function diagnose(button, answers = '') {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'กำลังดูใบ…';
  $('status').textContent = '';
  try {
    const res = await fetch('/api/diagnose', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image, crop, answers }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || (res.status === 429 ? 'ใช้ถี่เกินไป รอหนึ่งนาทีแล้วลองใหม่' : 'ตรวจไม่ได้ ลองใหม่อีกครั้ง'));
    const record = { at: Date.now(), thumb, data };
    if (data.is_plant || data.insect_only) save([record, ...load()]);
    render(record, true);
  } catch (err) {
    const msg = err instanceof TypeError ? 'ต่ออินเทอร์เน็ตไม่ได้ ลองใหม่' : err.message;
    if ($('result').hidden) $('status').textContent = msg; else alert(msg);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function section(parent, title, items) {
  if (!items?.length) return;
  const ul = el('ul');
  ul.append(...items.map((t) => el('li', t)));
  parent.append(el('h3', title), ul);
}

const SURE = { high: 'ค่อนข้างมั่นใจ', medium: 'ยังไม่แน่ใจ', low: 'ไม่แน่ใจ' };
const KIND = { disease: 'โรคพืช', pest: 'แมลงหรือสัตว์ศัตรู', nutrient: 'ธาตุอาหาร', other: 'สาเหตุอื่น', healthy: 'ดูปกติ', unknown: 'ยังไม่ทราบสาเหตุ' };

const RANK = { species: 'ระดับชนิด', genus: 'ระดับสกุล', family: 'ระดับวงศ์', order: 'ระดับอันดับ' };
const ROLE = { pest: 'ศัตรูพืช', beneficial: 'แมลงมีประโยชน์', neutral: 'ไม่เกี่ยวกับพืช', unknown: 'ยังบอกไม่ได้ว่าเป็นศัตรูหรือมีประโยชน์' };

function insectBlock(r, i) {
  r.append(el('h3', 'แมลงที่พบในภาพ'));
  const box = el('div', '', 'bug');
  box.append(el('p', i.name_th, 'bugname'));
  const sci = [i.scientific, i.scientific && RANK[i.rank], i.stage].filter(Boolean).join(' · ');
  if (sci) box.append(el('p', sci, 'note'));
  box.append(el('p', `${ROLE[i.role]} · ${SURE[i.confidence]}`));
  if (i.signs?.length) { const ul = el('ul'); ul.append(...i.signs.map((t) => el('li', t))); box.append(ul); }
  if (i.role === 'beneficial') box.append(el('p', 'แมลงชนิดนี้ช่วยกินศัตรูพืช อย่าฉีดพ่นสารทำลาย', 'note'));
  if (i.role === 'unknown' || i.confidence !== 'high') box.append(el('p', 'การระบุชนิดแมลงจากภาพถ่ายมือถือคลาดเคลื่อนได้ง่าย ถ่ายใกล้ๆ ให้เห็นปีก หนวด และขา แล้วให้เจ้าหน้าที่เกษตรช่วยยืนยันก่อนตัดสินใจกำจัด', 'note'));
  r.append(box);
}

function render({ thumb: pic, data }, fresh) {
  const r = $('report');
  r.replaceChildren();
  $('result-photo').src = pic;
  if (data.insect_only) {
    r.append(el('h2', data.name), el('p', 'ภาพนี้เห็นเฉพาะแมลง ไม่เห็นพืช', 'sure'));
    insectBlock(r, data.insect);
    section(r, 'ควรทำ', data.cultural);
    section(r, 'ชีววิธี', data.biological);
    r.append(el('p', 'ถ้าต้องการวินิจฉัยพืช ให้ถ่ายใบหรือส่วนที่ผิดปกติเพิ่ม', 'note'), el('p', 'ผลเบื้องต้นจาก AI อาจผิดได้', 'note'));
    const ag0 = data.agreement;
    if (ag0?.failed?.length) r.append(el('p', `AI ที่ตอบไม่ได้: ${ag0.failed.join(', ')}`, 'note'));
  } else if (!data.is_plant) {
    r.append(el('h2', 'ไม่เห็นพืชในภาพ'), el('p', 'ถ่ายใกล้ใบหรือส่วนที่ผิดปกติ ในที่แสงสว่าง'));
  } else {
    const ag = data.agreement;
    const vote = !ag ? '' : ag.answered > 1 ? `AI เห็นตรงกัน ${ag.agree} จาก ${ag.answered}` : 'มี AI ตอบเพียง 1 ตัว ผลอาจคลาดเคลื่อน';
    r.append(el('h2', data.name), el('p', [data.crop, KIND[data.category], SURE[data.confidence], vote].filter(Boolean).join(' · '), 'sure'));
    section(r, 'สิ่งที่เห็นในภาพ', data.observed);
    if (data.insect) insectBlock(r, data.insect);
    section(r, 'ช่วยตอบเพิ่ม', data.questions);
    section(r, '1. จัดการแปลงก่อน', data.cultural);
    section(r, '2. ชีววิธี', data.biological);
    const box = el('div', '', 'chem');
    box.append(el('h3', '3. สารเคมี เมื่อจำเป็น'));
    if (data.chemical) {
      const c = data.chemical;
      const ul = el('ul');
      ul.append(...c.items.map((t) => el('li', t)));
      const a = el('a', c.source.title);
      a.href = c.source.url; a.target = '_blank'; a.rel = 'noopener';
      box.append(el('p', `สำหรับ${c.label} เลือกใช้อย่างใดอย่างหนึ่ง ${c.every}`), ul,
        el('p', 'อ่านฉลากก่อนใช้ สวมชุดป้องกัน และถามเจ้าหน้าที่เกษตรว่าสารยังขึ้นทะเบียนอยู่', 'note'), a);
    } else {
      box.append(el('p', 'ยังไม่มีรายการสารที่ยืนยันได้สำหรับผลนี้ ปรึกษาสำนักงานเกษตรอำเภอก่อนใช้สาร'));
    }
    r.append(box, el('p', 'ผลเบื้องต้นจาก AI อาจผิดได้', 'note'));
    if (ag?.failed?.length) r.append(el('p', `AI ที่ตอบไม่ได้: ${ag.failed.join(', ')}`, 'note'));
  }
  $('answers').value = '';
  $('more').hidden = !(fresh && data.questions?.length);
  show('result');
}

function renderHistory() {
  const list = load();
  $('list').replaceChildren(...list.map((rec) => {
    const li = el('li'), b = el('button'), img = el('img'), span = el('span');
    img.src = rec.thumb; img.alt = '';
    span.append(el('span', rec.data.name), el('br'), el('small', new Date(rec.at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })));
    b.append(img, span);
    b.onclick = () => render(rec, false);
    li.append(b);
    return li;
  }));
  if (!list.length) $('list').append(el('li', 'ยังไม่มี ถ่ายภาพใบแรกได้จากหน้าแรก'));
  show('history');
}

$('camera').onchange = $('gallery').onchange = pick;
$('check').onclick = (e) => diagnose(e.currentTarget);
$('again').onclick = (e) => diagnose(e.currentTarget, $('answers').value.trim());
$('to-history').onclick = renderHistory;
for (const b of document.querySelectorAll('.back')) b.onclick = () => show('home');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
