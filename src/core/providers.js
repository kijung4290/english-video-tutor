'use strict';
// 여러 AI 회사의 대화형 모델을 같은 방식으로 부른다.
// 회사마다 주소·인증·요청 모양이 달라서 kind(openai·anthropic·gemini·ollama)별로 요청을 만들고 응답을 읽는다.

const PROVIDERS = {
  openai: { label: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1', needsKey: true, keyUrl: 'https://platform.openai.com/api-keys' },
  anthropic: { label: 'Claude (Anthropic)', kind: 'anthropic', base: 'https://api.anthropic.com/v1', needsKey: true, keyUrl: 'https://console.anthropic.com/settings/keys' },
  gemini: { label: 'Google Gemini', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', needsKey: true, keyUrl: 'https://aistudio.google.com/apikey' },
  openrouter: { label: 'OpenRouter (여러 회사 모델)', kind: 'openai', base: 'https://openrouter.ai/api/v1', needsKey: true, keyUrl: 'https://openrouter.ai/keys' },
  groq: { label: 'Groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', needsKey: true, keyUrl: 'https://console.groq.com/keys' },
  deepseek: { label: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com/v1', needsKey: true, keyUrl: 'https://platform.deepseek.com/api_keys' },
  ollama: { label: 'Ollama (내 PC, 무료)', kind: 'ollama', base: 'http://localhost:11434', needsKey: false },
  custom: { label: 'OpenAI 호환 주소 직접 입력 (LM Studio 등)', kind: 'openai', base: 'http://localhost:1234/v1', needsKey: false },
};

// 출력 토큰을 8192까지만 받는 곳 (넘기면 400 오류). OpenAI·Claude·Gemini는 모델이 받는 만큼 보낸다.
const OUTPUT_CAP = { deepseek: 8192, groq: 8192 };
// Ollama는 입력 창(num_ctx) 기본값이 작아서 긴 받아쓰기가 조용히 잘린다. 넉넉히 잡는다.
const OLLAMA_CTX = 16384;
// 내 PC에서 돌리는 모델은 느려서 더 오래 기다린다.
const timeoutFor = p => (p.kind === 'ollama' || p.id === 'custom' ? 600000 : 240000);

function providerInfo(id, overrides = {}) {
  const p = PROVIDERS[id];
  if (!p) throw new Error('알 수 없는 AI 회사예요: ' + id);
  return { id, ...p, base: (overrides.base || p.base).replace(/\/+$/, '') };
}

/** 대화 요청 하나를 fetch에 넘길 { url, init } 로 만든다. */
function buildChatRequest(cfg, { system, user, json = true, maxTokens = 8000, temperature = 0.2, omitTemperature = false }) {
  const p = providerInfo(cfg.provider, cfg);
  const model = String(cfg.model || '').trim();
  if (!model) throw new Error('설정에서 해석에 쓸 모델을 골라 주세요.');
  if (p.needsKey && !cfg.apiKey) throw new Error(p.label + ' API 키를 설정에 넣어 주세요.');
  const headers = { 'content-type': 'application/json' };
  const max = Math.min(maxTokens, OUTPUT_CAP[p.id] || Infinity);

  if (p.kind === 'anthropic') {
    headers['x-api-key'] = cfg.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    // 최신 Claude 모델은 temperature 설정을 받지 않으므로(오류 400) 기본 생략한다
    return { url: p.base + '/messages', init: { method: 'POST', headers, body: JSON.stringify({
      model, max_tokens: max, system, messages: [{ role: 'user', content: user }] }) } };
  }
  if (p.kind === 'gemini') {
    headers['x-goog-api-key'] = cfg.apiKey;
    const name = model.startsWith('models/') ? model : 'models/' + model;
    const generationConfig = { maxOutputTokens: max, ...(json ? { responseMimeType: 'application/json' } : {}) };
    if (!omitTemperature) generationConfig.temperature = temperature;
    return { url: p.base + '/' + name + ':generateContent', init: { method: 'POST', headers, body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig }) } };
  }
  if (p.kind === 'ollama') {
    const options = { num_ctx: OLLAMA_CTX, num_predict: max };
    if (!omitTemperature) options.temperature = temperature;
    return { url: p.base + '/api/chat', init: { method: 'POST', headers, body: JSON.stringify({
      model, stream: false, ...(json ? { format: 'json' } : {}), options,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) } };
  }
  // OpenAI 및 호환 (OpenRouter·Groq·DeepSeek·LM Studio)
  if (cfg.apiKey) headers.authorization = 'Bearer ' + cfg.apiKey;
  if (p.id === 'openrouter') { headers['HTTP-Referer'] = 'https://github.com/kijung4290'; headers['X-Title'] = 'Video English Tutor'; }
  const body = { model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
  if (!omitTemperature && !(p.id === 'openai' && /^(o\d|gpt-5)/i.test(model))) body.temperature = temperature;
  if (json && p.id !== 'custom') body.response_format = { type: 'json_object' };
  // 새 OpenAI 추론 모델은 max_tokens 대신 max_completion_tokens 를 받는다
  if (p.id === 'openai') body.max_completion_tokens = max; else body.max_tokens = max;
  return { url: p.base + '/chat/completions', init: { method: 'POST', headers, body: JSON.stringify(body) } };
}

/** 응답 JSON에서 모델이 쓴 글자만 꺼낸다. */
function readChatResponse(kind, data) {
  if (kind === 'anthropic') return (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  if (kind === 'gemini') {
    const cand = (data.candidates || [])[0];
    if (!cand) throw new Error('Gemini가 답을 주지 않았어요' + (data.promptFeedback ? ' (' + JSON.stringify(data.promptFeedback) + ')' : '') + '.');
    return ((cand.content || {}).parts || []).map(p => p.text || '').join('');
  }
  if (kind === 'ollama') return (data.message || {}).content || '';
  const choice = (data.choices || [])[0];
  if (!choice) throw new Error('모델이 답을 주지 않았어요.');
  return (choice.message || {}).content || '';
}

/** 출력 한도에 걸려 답이 중간에 잘렸는지 */
function wasTruncated(kind, data) {
  if (kind === 'anthropic') return data.stop_reason === 'max_tokens';
  if (kind === 'gemini') return ((data.candidates || [])[0] || {}).finishReason === 'MAX_TOKENS';
  if (kind === 'ollama') return data.done_reason === 'length';
  return ((data.choices || [])[0] || {}).finish_reason === 'length';
}

/** 모델 답에서 JSON 하나를 꺼낸다. ```json 울타리나 앞뒤 설명이 붙어 있어도 읽는다. */
function extractJSON(text) {
  const t = String(text || '').trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const src = fenced ? fenced[1] : t;
  try { return JSON.parse(src); } catch (_) { /* 아래에서 다시 */ }
  const start = src.search(/[\[{]/);
  if (start < 0) throw new Error('모델 답에서 JSON을 찾지 못했어요.');
  const open = src[start], close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return JSON.parse(src.slice(start, i + 1));
  }
  throw new Error('모델 답의 JSON이 중간에 끊겼어요. (답이 너무 길면 한 번에 보내는 문장 수를 줄여 주세요)');
}

/** fatal: 다시 보내도 결과가 같은 오류 (키·모델·요청 형식). 다시 시도하지 않는다. */
function apiError(status, bodyText, label) {
  let msg = bodyText;
  try { const j = JSON.parse(bodyText); msg = (j.error && (j.error.message || j.error)) || j.message || bodyText; } catch (_) { /* 글자 그대로 */ }
  msg = String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 300);
  let err;
  if (status === 401 || status === 403) err = new Error(label + ' 키가 맞지 않거나 권한이 없어요. (' + msg + ')');
  else if (status === 404) err = new Error(label + '에서 모델이나 주소를 찾지 못했어요. 모델 이름을 확인해 주세요. (' + msg + ')');
  else if (status === 429) err = new Error(label + ' 사용 한도에 걸렸어요. 잠시 뒤 다시 해 주세요. (' + msg + ')');
  else err = new Error(label + ' 오류 ' + status + ': ' + msg);
  err.status = status;
  err.fatal = status >= 400 && status < 500 && status !== 408 && status !== 429;
  return err;
}

/** 출력 토큰 한도를 넘었다는 400 오류인지 */
const TOO_MANY_TOKENS = /max_tokens|max_completion_tokens|maxOutputTokens|max_output_tokens|num_predict|maximum.{0,60}tokens|tokens.{0,60}(maximum|exceed|limit)/i;
/** temperature 파라미터를 받지 않는 모델의 400 오류인지 */
const NO_TEMPERATURE = /temperature.{0,60}(deprecated|not supported|unsupported|does not support|not allowed|must not be set|unrecognized|cannot be set|only.*1(\.0)?)/i;

/** 취소하면 바로 깨는 잠깐 쉬기 */
function sleep(ms, signal) {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    if (signal) { if (signal.aborted) done(); else signal.addEventListener('abort', done, { once: true }); }
  });
}

/**
 * 모델에게 묻고 JSON 객체를 돌려받는다.
 * - 429·5xx·네트워크 오류는 잠깐 쉬었다 다시 시도한다. 키·모델·요청 형식 오류(4xx)는 바로 알린다.
 * - 출력 한도를 넘었다는 400이면 한도를 낮춰(8192 → 4096) 다시 보낸다.
 * - 답이 한도에 걸려 잘렸으면 다시 보내도 같으므로 code 'TRUNCATED'로 바로 알린다(파이프라인이 묶음을 나눈다).
 */
async function chatJSON(cfg, prompt, { fetchImpl = fetch, signal, tries = 3, timeoutMs } = {}) {
  const p = providerInfo(cfg.provider, cfg);
  const wait = timeoutMs || timeoutFor(p);
  let lastErr;
  let req = { ...prompt };
  for (let i = 0; i < tries; i++) {
    if (signal && signal.aborted) throw new Error('취소했어요.');
    const { url, init } = buildChatRequest(cfg, req);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), wait);
    const onAbort = () => ctrl.abort();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetchImpl(url, { ...init, signal: ctrl.signal });
      const body = await res.text();
      if (!res.ok) {
        const err = apiError(res.status, body, p.label);
        const cur = req.maxTokens || 8000;
        if (res.status === 400 && TOO_MANY_TOKENS.test(body) && cur > 4096) {
          req = { ...req, maxTokens: cur > 8192 ? 8192 : 4096 };
          i--; // 한도 낮추기는 시도 횟수에 넣지 않는다
          continue;
        }
        if (res.status === 400 && !req.omitTemperature && NO_TEMPERATURE.test(body)) {
          req = { ...req, omitTemperature: true };
          i--; // temperature 빼고 재시도는 횟수에 넣지 않는다
          continue;
        }
        throw err;
      }
      const data = JSON.parse(body);
      const text = readChatResponse(p.kind, data);
      let obj;
      try { obj = extractJSON(text); } catch (e) {
        if (wasTruncated(p.kind, data)) {
          const cut = new Error('모델 답이 출력 한도에 걸려 잘렸어요. 한 번에 보내는 문장 수를 줄이거나 더 큰 모델을 써 주세요.');
          cut.code = 'TRUNCATED';
          cut.fatal = true;
          throw cut;
        }
        throw e;
      }
      if (!obj || typeof obj !== 'object') throw new Error('모델 답이 JSON 객체가 아니에요.');
      return obj;
    } catch (e) {
      if (signal && signal.aborted) throw new Error('취소했어요.');
      if (e.fatal || /설정에|모델을 골라/.test(e.message)) throw e;
      lastErr = e.name === 'AbortError' ? new Error(p.label + ' 응답이 ' + Math.round(wait / 1000) + '초 안에 오지 않았어요.') : e;
      await sleep((lastErr.status === 429 ? 4500 : 1200) * (i + 1), signal);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr || new Error('모델 호출에 실패했어요.');
}

// 대화에 쓰지 않는 모델 (임베딩·음성·그림 등)은 목록에서 뺀다
const NOT_CHAT = /(embed|tts|whisper|dall-e|davinci|babbage|moderation|transcribe|realtime|image|audio|search|guard)/i;

/** 고를 수 있는 모델 이름 목록. */
async function listModels(cfg, { fetchImpl = fetch } = {}) {
  const p = providerInfo(cfg.provider, cfg);
  if (p.needsKey && !cfg.apiKey) throw new Error(p.label + ' API 키를 먼저 넣어 주세요.');
  let url = p.base + '/models', headers = {};
  if (p.kind === 'anthropic') { headers = { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }; url = p.base + '/models?limit=1000'; }
  else if (p.kind === 'gemini') { headers = { 'x-goog-api-key': cfg.apiKey }; url = p.base + '/models?pageSize=1000'; }
  else if (p.kind === 'ollama') url = p.base + '/api/tags';
  else if (cfg.apiKey) headers = { authorization: 'Bearer ' + cfg.apiKey };
  const res = await fetchImpl(url, { headers });
  const body = await res.text();
  if (!res.ok) throw apiError(res.status, body, p.label);
  const data = JSON.parse(body);
  let names;
  if (p.kind === 'gemini') names = (data.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  else if (p.kind === 'ollama') names = (data.models || []).map(m => m.name);
  else names = (data.data || []).map(m => m.id);
  if (p.kind === 'openai' || p.kind === 'gemini') names = names.filter(n => !NOT_CHAT.test(n));
  return [...new Set(names.filter(Boolean))].sort();
}

module.exports = { PROVIDERS, providerInfo, buildChatRequest, readChatResponse, wasTruncated, extractJSON, chatJSON, listModels, sleep };
