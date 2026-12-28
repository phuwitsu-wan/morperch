import { buildGeminiBody, buildPrompt } from './core.mjs';

export class ProviderError extends Error {
  constructor(id, status) { super(`${id} ${status}`); this.id = id; this.status = status; }
}

async function post(id, url, headers, body, doFetch) {
  let res;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(40_000)
    });
  } catch { throw new ProviderError(id, 'timeout'); }
  if (!res.ok) {
    console.error(id, res.status, (await res.text().catch(() => '')).slice(0, 300));
    throw new ProviderError(id, res.status);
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

// ผู้ช่วยแต่ละตัวจะทำงานก็ต่อเมื่อตั้งค่าคีย์ไว้
export function configuredProviders(env) {
  const list = [];
  if (env.GEMINI_API_KEY) {
    const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
    list.push({ id: 'gemini', async run(input, f) {
      const data = await post('gemini', `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        { 'x-goog-api-key': env.GEMINI_API_KEY }, buildGeminiBody(input), f);
      return (data?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    } });
  }
  if (env.GROQ_API_KEY) {
    const model = env.GROQ_MODEL || 'qwen/qwen3.8-27b';
    list.push({ id: 'groq', async run(input, f) {
      return openaiText(await post('groq', 'https://api.groq.com/openai/v1/chat/completions',
        { authorization: `Bearer ${env.GROQ_API_KEY}` }, openaiBody(model, input), f));
    } });
  }
  if (env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID) {
    const model = env.CLOUDFLARE_MODEL || '@cf/google/gemma-4-26b-a4b-it';
    const acct = encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID);
    list.push({ id: 'cloudflare', async run(input, f) {
      return openaiText(await post('cloudflare', `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/v1/chat/completions`,
        { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, openaiBody(model, input), f));
    } });
  }
  return list;
}
