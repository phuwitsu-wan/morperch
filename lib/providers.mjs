import { buildGeminiBody, buildPrompt } from './core.mjs';

export class ProviderError extends Error {
  constructor(id, status, detail = '') {
    super(`${id} ${status}`);
    this.id = id; this.status = status;
    this.detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 140);
  }
}

const redact = (text, secrets) => secrets.reduce((t, s) => t.split(s).join('***'), String(text));

async function post(id, url, headers, body, doFetch, secrets) {
  let res;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000)
    });
  } catch { throw new ProviderError(id, 'timeout'); }
  if (!res.ok) {
    const text = redact((await res.text().catch(() => '')).slice(0, 300), secrets);
    console.error(id, res.status, text);
    throw new ProviderError(id, res.status, text);
  }
  try { return await res.json(); } catch { throw new ProviderError(id, 'bad-json'); }
}

function openaiBody(model, input) {
  const { image } = input;
  return {
    model, temperature: 0.2, max_tokens: 900,
    messages: [{ role: 'user', content: [
      { type: 'text', text: buildPrompt(input) },
      { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.data}` } }
    ] }]
  };
}
function openaiText(data) {
  const c = (data?.choices ?? data?.result?.choices)?.[0]?.message?.content;
  return Array.isArray(c) ? c.map((p) => p.text || '').join('') : String(c ?? '');
}

// ลองโมเดลตามลำดับ ถ้าบริการตอบด้วยรหัสที่แปลว่าโมเดลนี้ใช้ไม่ได้ตอนนี้ จึงลองตัวถัดไป
async function firstWorking(models, retryOn, call) {
  let last;
  for (const m of models) {
    try { return await call(m); }
    catch (e) {
      last = e;
      if (!(e instanceof ProviderError) || !retryOn.includes(e.status)) throw e;
    }
  }
  throw last;
}
// หาโมเดลฟรีของ OpenRouter ที่รับภาพได้ (เปลี่ยนบ่อย จึงถามรายการสดและจำไว้ 1 ชั่วโมง)
const OR_FALLBACK = ['openrouter/free'];
let orCache = { at: 0, ids: null };
async function openrouterModels(key, f) {
  if (orCache.ids && Date.now() - orCache.at < 3_600_000) return orCache.ids;
  try {
    const res = await f('https://openrouter.ai/api/v1/models?input_modalities=image', {
      headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()).data ?? [];
    const ids = data.filter((m) => m?.id?.endsWith(':free') && m.architecture?.input_modalities?.includes('image')
      && Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0)
      .sort((a, b) => (b.context_length || 0) - (a.context_length || 0)).map((m) => m.id).slice(0, 4);
    orCache = { at: Date.now(), ids: ids.length ? [...ids, ...OR_FALLBACK] : OR_FALLBACK };
  } catch { return OR_FALLBACK; }
  return orCache.ids;
}
export const _resetOpenrouterCache = () => { orCache = { at: 0, ids: null }; };

const pick = (v, fallback) => (v ? [v.trim()] : fallback);

// ผู้ช่วยแต่ละตัวจะทำงานก็ต่อเมื่อตั้งค่าคีย์ไว้
export function configuredProviders(env) {
  const list = [];
  const secrets = [env.GEMINI_API_KEY, env.GROQ_API_KEY, env.CLOUDFLARE_API_TOKEN, env.CLOUDFLARE_ACCOUNT_ID, env.OPENROUTER_API_KEY]
    .map((v) => (v || '').trim()).filter((v) => v.length >= 8);

  if (env.GEMINI_API_KEY) {
    const key = env.GEMINI_API_KEY.trim();
    const models = pick(env.GEMINI_MODEL, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']);
    // โควตาของ Gemini แยกตามโมเดล และ 503 คือโมเดลนั้นกำลังคนใช้มาก จึงลองตัวถัดไปได้
    list.push({ id: 'gemini', run: (input, f) => firstWorking(models, [404, 429, 500, 503], async (model) => {
      const data = await post('gemini', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { 'x-goog-api-key': key }, buildGeminiBody(input), f, secrets);
      return (data?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    }) });
  }
  if (env.GROQ_API_KEY) {
    const key = env.GROQ_API_KEY.trim();
    const models = pick(env.GROQ_MODEL, ['qwen/qwen3.8-27b']);
    list.push({ id: 'groq', run: (input, f) => firstWorking(models, [404], async (model) =>
      openaiText(await post('groq', 'https://api.groq.com/openai/v1/chat/completions',
        { authorization: `Bearer ${key}` }, openaiBody(model, input), f, secrets))) });
  }
  if (env.CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_ACCOUNT_ID) {
    const token = (env.CLOUDFLARE_API_TOKEN || '').trim();
    const acct = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const models = pick(env.CLOUDFLARE_MODEL, ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.2-11b-vision-instruct']);
    list.push({ id: 'cloudflare', run: async (input, f) => {
      if (!token) throw new ProviderError('cloudflare', 'ตั้งค่าผิด', 'ยังไม่ได้ใส่ CLOUDFLARE_API_TOKEN');
      if (/^cfk_/i.test(token)) throw new ProviderError('cloudflare', 'ตั้งค่าผิด', 'ค่าที่ขึ้นต้น cfk_ คือ Global API Key ใช้ไม่ได้ ต้องสร้าง API Token (ขึ้นต้น cfut_ หรือ cfat_) จากหน้า Workers AI > Use REST API');
      // Account ID ของ Cloudflare เป็นรหัสฐานสิบหก 32 ตัว ถ้าไม่ใช่ มักเป็นเพราะใส่ API token ผิดช่อง
      if (!/^[0-9a-f]{32}$/i.test(acct)) throw new ProviderError('cloudflare', 'ตั้งค่าผิด', 'CLOUDFLARE_ACCOUNT_ID ต้องเป็นรหัส 32 ตัว (0-9, a-f) ตรวจว่าไม่ได้ใส่ API token ผิดช่อง');
      return firstWorking(models, [400, 404], async (model) =>
        openaiText(await post('cloudflare', `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/v1/chat/completions`,
          { authorization: `Bearer ${token}` }, openaiBody(model, input), f, secrets)));
    } });
  }
  if (env.OPENROUTER_API_KEY) {
    const key = env.OPENROUTER_API_KEY.trim();
    list.push({ id: 'openrouter', run: async (input, f) => {
      const models = env.OPENROUTER_MODEL ? [env.OPENROUTER_MODEL.trim()] : await openrouterModels(key, f);
      // โมเดลฟรีมักถูกจำกัดโควตา/ปิดชั่วคราว จึงลองตัวถัดไปเมื่อเจอรหัสเหล่านี้
      return firstWorking(models, [400, 402, 404, 408, 429, 500, 502, 503], async (model) =>
        openaiText(await post('openrouter', 'https://openrouter.ai/api/v1/chat/completions',
          { authorization: `Bearer ${key}`, 'x-title': 'Bai Mai Mor' }, openaiBody(model, input), f, secrets)));
    } });
  }
  return list;
}
