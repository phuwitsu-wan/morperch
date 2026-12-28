import { buildGeminiBody, buildPrompt } from './core.mjs';

export class ProviderError extends Error {
  constructor(id, status, detail = '') {
    super(`${id} ${status}`);
    this.id = id; this.status = status;
    this.detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 140);
  }
}

async function post(id, url, headers, body, doFetch) {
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
    const text = (await res.text().catch(() => '')).slice(0, 300);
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

// ลองโมเดลตามลำดับ ถ้าบริการตอบว่าไม่พบโมเดลจึงลองตัวถัดไป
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
const pick = (v, fallback) => (v ? [v] : fallback);

// ผู้ช่วยแต่ละตัวจะทำงานก็ต่อเมื่อตั้งค่าคีย์ไว้
export function configuredProviders(env) {
  const list = [];
  if (env.GEMINI_API_KEY) {
    const models = pick(env.GEMINI_MODEL, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash']);
    list.push({ id: 'gemini', run: (input, f) => firstWorking(models, [404], async (model) => {
      const data = await post('gemini', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { 'x-goog-api-key': env.GEMINI_API_KEY.trim() }, buildGeminiBody(input), f);
      return (data?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    }) });
  }
  if (env.GROQ_API_KEY) {
    const models = pick(env.GROQ_MODEL, ['qwen/qwen3.8-27b']);
    list.push({ id: 'groq', run: (input, f) => firstWorking(models, [404], async (model) =>
      openaiText(await post('groq', 'https://api.groq.com/openai/v1/chat/completions',
        { authorization: `Bearer ${env.GROQ_API_KEY.trim()}` }, openaiBody(model, input), f))) });
  }
  if (env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID) {
    const models = pick(env.CLOUDFLARE_MODEL, ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.2-11b-vision-instruct']);
    const acct = encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID.trim());
    list.push({ id: 'cloudflare', run: (input, f) => firstWorking(models, [400, 404], async (model) =>
      openaiText(await post('cloudflare', `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/v1/chat/completions`,
        { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN.trim()}` }, openaiBody(model, input), f))) });
  }
  return list;
}
