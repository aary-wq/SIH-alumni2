/**
 * Centralized LLM gateway for AI Interviewer with model-specific & account-level fallback.
 *
 * Primary model (read strictly from env):
 *   GROQ_API_KEY + GROQ_MODEL (e.g. "openai/gpt-oss-120b")
 *
 * Hardcoded fallback sequence (never placed in .env):
 *   1. "qwen/qwen3.8-27b" (Groq API, treated independently from primary model limits)
 *   2. "gemini-3.5-flash-lite" (Google Gemini API via existing GEMINI_API_KEY)
 *   3. "openai/gpt-oss-20b" (Groq API, third fallback when Gemini fails & Groq account still works)
 */

const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

const FALLBACK_QWEN_MODEL = 'qwen/qwen3.8-27b';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_GPT_OSS_20B_MODEL = 'openai/gpt-oss-20b';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getGroqPrimaryModel() {
  return (process.env.GROQ_MODEL || '').trim() || null;
}

function parseRetryAfterMs(headers, errMessage) {
  const retryHeader = headers?.get?.('retry-after');
  if (retryHeader) {
    const secs = Number(retryHeader);
    if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  }
  const msgMatch = String(errMessage || '').match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s|m)/i);
  if (msgMatch) {
    const num = Number(msgMatch[1]);
    const unit = msgMatch[2].toLowerCase();
    if (unit === 'ms') return Math.round(num);
    if (unit === 's') return Math.round(num * 1000);
    if (unit === 'm') return Math.round(num * 60000);
  }
  return null;
}

/**
 * Classifies provider HTTP errors so we distinguish:
 * - application_input_error: invalid prompt/caller bug -> never fallback
 * - account_provider_unavailable: invalid key, billing, or org-wide Groq restriction -> skip remaining Groq models straight to Gemini
 * - model_unavailable_or_limited: model-specific 429/404/context/5xx/timeout -> proceed to next fallback model (including Qwen)
 */
function classifyProviderError(provider, status, errorBody, rawText, headers) {
  const errObj = errorBody?.error || {};
  const msg = String(errObj.message || rawText || `HTTP ${status}`).trim();
  const code = String(errObj.code || errObj.status || '').toLowerCase();
  const lowerMsg = msg.toLowerCase();
  const retryAfterMs = parseRetryAfterMs(headers, msg);

  if (status === 401 || status === 402 || status === 403) {
    return {
      category: 'account_provider_unavailable',
      skipProvider: true,
      retryableOnce: false,
      retryAfterMs,
      message: msg,
    };
  }

  if (provider === 'groq') {
    // Strip documentation/upgrade URLs (e.g. ".../settings/billing") so model-specific 429 limits don't misclassify as billing failures
    const msgWithoutUrls = lowerMsg.replace(/https?:\/\/\S+/g, ' ');
    const combined = `${code} ${msgWithoutUrls}`;
    const isPerModelLimit =
      /rate\s+limit\s+reached\s+for\s+model|model_not_found|model.*decommissioned|tokens\s+per\s+(?:minute|day)|requests\s+per\s+(?:minute|day)|\b(?:tpm|rpm|tpd|rpd)\b|context_length_exceeded/i.test(
        combined
      );
    const isOrgWideQuota =
      !isPerModelLimit &&
      /insufficient_quota|invalid_api_key|\bbilling\b|\bcredit\b|spend\s*limit|plan\s*limit|account\s+(?:deactivated|disabled|suspended|restricted)|organization\s+(?:deactivated|disabled|suspended|restricted)|quota\s+exceeded\s+for\s+your\s+(?:account|organization)/i.test(
        combined
      );
    if (isOrgWideQuota) {
      return {
        category: 'account_provider_unavailable',
        skipProvider: true,
        retryableOnce: false,
        retryAfterMs,
        message: msg,
      };
    }

    // Model-specific limits or availability
    if (
      isPerModelLimit ||
      status === 429 ||
      status === 404 ||
      status === 413 ||
      status === 408 ||
      status >= 500 ||
      /does not exist|not supported|rate_limit_exceeded/i.test(combined)
    ) {
      const shortRetry =
        status === 429 || status >= 500 ? retryAfterMs !== null && retryAfterMs <= 2500 : false;
      return {
        category: 'model_unavailable_or_limited',
        skipProvider: false,
        retryableOnce: shortRetry,
        retryAfterMs: shortRetry ? retryAfterMs : null,
        message: msg,
      };
    }

    // Status 400 could be json_validate_failed / model parameter incompatibility -> try next model
    if (status === 400) {
      if (/json|tool|response_format|schema|max_tokens|model|unsupported/i.test(`${code} ${lowerMsg}`)) {
        return {
          category: 'model_unavailable_or_limited',
          skipProvider: false,
          retryableOnce: false,
          retryAfterMs: null,
          message: msg,
        };
      }
      return {
        category: 'application_input_error',
        skipProvider: false,
        retryableOnce: false,
        retryAfterMs: null,
        message: msg,
      };
    }
  }

  // Gemini error classification
  if (status === 429 || status === 404 || status >= 500) {
    return {
      category: 'model_unavailable_or_limited',
      skipProvider: false,
      retryableOnce: (status === 429 || status >= 500) && retryAfterMs !== null && retryAfterMs <= 2500,
      retryAfterMs,
      message: msg,
    };
  }

  return {
    category: 'application_input_error',
    skipProvider: false,
    retryableOnce: false,
    retryAfterMs: null,
    message: msg,
  };
}

function extractBalancedJson(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText.trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) text = fenceMatch[1].trim();

  const firstObj = text.indexOf('{');
  const firstArr = text.indexOf('[');
  let start = -1;
  if (firstObj !== -1 && firstArr !== -1) start = Math.min(firstObj, firstArr);
  else start = Math.max(firstObj, firstArr);
  if (start === -1) return text;

  const openCh = text[start];
  const closeCh = openCh === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escapeNext = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
  }
  return text.slice(start);
}

function parseJsonStrictOrBalanced(rawText) {
  const cleaned = extractBalancedJson(rawText);
  return JSON.parse(cleaned);
}

/**
 * Attempts to salvage complete JSON item objects inside a truncated "questions": [ {...}, {...} ... array
 * so large MCQ generation calls keep all already-generated valid questions and only ask for missing ones.
 */
function salvageTruncatedJsonObjectsFromArray(rawText, arrayKey = 'questions') {
  if (!rawText || typeof rawText !== 'string') return [];
  const keyRe = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`, 'i');
  const m = rawText.match(keyRe);
  const startIdx = m ? m.index + m[0].length : rawText.indexOf('[');
  if (startIdx < 0) return [];

  const items = [];
  let i = startIdx;
  while (i < rawText.length) {
    // Advance to next '{'
    while (i < rawText.length && rawText[i] !== '{' && rawText[i] !== ']') i++;
    if (i >= rawText.length || rawText[i] === ']') break;

    const objStart = i;
    let depth = 0;
    let inString = false;
    let escapeNext = false;
    let completed = false;

    for (; i < rawText.length; i++) {
      const ch = rawText[i];
      if (escapeNext) {
        escapeNext = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escapeNext = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            const snippet = rawText.slice(objStart, i + 1);
            try {
              items.push(JSON.parse(snippet));
            } catch {
              // ignore malformed partial item
            }
            i++;
            completed = true;
            break;
          }
        }
      }
    }
    if (!completed) break; // truncated mid-object
  }
  return items;
}

async function callGroqChat({ model, systemPrompt, userPrompt, temperature = 0.35, maxTokens = 4096, timeoutMs = 60000 }) {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('GROQ_API_KEY is not configured on the server.');
    err.statusCode = 401;
    err.classification = { category: 'account_provider_unavailable', skipProvider: true, retryableOnce: false };
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: userPrompt },
        ],
        temperature,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsedBody = null;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = null;
    }

    if (!res.ok) {
      const classification = classifyProviderError('groq', res.status, parsedBody, rawText, res.headers);
      const err = new Error(classification.message || `Groq HTTP ${res.status}`);
      err.statusCode = res.status;
      err.classification = classification;
      throw err;
    }

    const choice = parsedBody?.choices?.[0];
    const content = (choice?.message?.content || '').trim();
    const finishReason = choice?.finish_reason || 'stop';
    if (!content) {
      const err = new Error(`Empty response from Groq model ${model}`);
      err.statusCode = 502;
      err.classification = { category: 'model_unavailable_or_limited', skipProvider: false, retryableOnce: false };
      throw err;
    }

    return {
      provider: 'groq',
      modelUsed: parsedBody?.model || model,
      text: content,
      truncated: finishReason === 'length',
      finishReason,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      const tErr = new Error(`Groq request timed out for ${model}`);
      tErr.statusCode = 504;
      tErr.classification = { category: 'model_unavailable_or_limited', skipProvider: false, retryableOnce: false };
      throw tErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiFallback({ model, systemPrompt, userPrompt, responseSchema = null, temperature = 0.35, maxOutputTokens = 8192, timeoutMs = 60000 }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.statusCode = 503;
    err.classification = { category: 'account_provider_unavailable', skipProvider: true, retryableOnce: false };
    throw err;
  }

  const url = `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const combinedPrompt = systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt;
  const generationConfig = {
    temperature,
    maxOutputTokens,
    responseMimeType: 'application/json',
  };
  if (responseSchema) generationConfig.responseSchema = responseSchema;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: combinedPrompt }] }],
        generationConfig,
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let parsedBody = null;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = null;
    }

    if (!res.ok) {
      const classification = classifyProviderError('gemini', res.status, parsedBody, rawText, res.headers);
      const err = new Error(classification.message || `Gemini HTTP ${res.status}`);
      err.statusCode = res.status;
      err.classification = classification;
      throw err;
    }

    const candidate = parsedBody?.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('').trim();
    const finishReason = candidate?.finishReason || 'STOP';
    if (!text) {
      const err = new Error(`Empty response from Gemini fallback model ${model}`);
      err.statusCode = 502;
      err.classification = { category: 'model_unavailable_or_limited', skipProvider: false, retryableOnce: false };
      throw err;
    }

    return {
      provider: 'gemini',
      modelUsed: model,
      text,
      truncated: finishReason === 'MAX_TOKENS',
      finishReason,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      const tErr = new Error(`Gemini request timed out for ${model}`);
      tErr.statusCode = 504;
      tErr.classification = { category: 'model_unavailable_or_limited', skipProvider: false, retryableOnce: false };
      throw tErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes a structured JSON LLM request across the four-model sequence:
 *   1. process.env.GROQ_MODEL (primary, e.g. openai/gpt-oss-120b)
 *   2. qwen/qwen3.8-27b (Groq fallback 1)
 *   3. gemini-3.5-flash-lite (Gemini fallback 2)
 *   4. openai/gpt-oss-20b (Groq fallback 3)
 *
 * Supports optional allowTruncated=true (e.g. large MCQ generation where partial items are salvaged).
 */
async function callInterviewerLLM({
  operation = 'interviewer_task',
  userId = 'anonymous',
  systemPrompt = '',
  userPrompt,
  geminiSchema = null,
  temperature = 0.3,
  maxTokens = 4096,
  timeoutMs = 60000,
  allowTruncated = false,
}) {
  const primaryGroqModel = getGroqPrimaryModel() || 'openai/gpt-oss-120b';
  const rawCandidates = [
    { provider: 'groq', model: primaryGroqModel, role: 'primary' },
    { provider: 'groq', model: FALLBACK_QWEN_MODEL, role: 'fallback_groq_1' },
    { provider: 'gemini', model: FALLBACK_GEMINI_MODEL, role: 'fallback_gemini' },
    { provider: 'groq', model: FALLBACK_GPT_OSS_20B_MODEL, role: 'fallback_groq_2' },
  ];

  // Preserve exact priority sequence while deduplicating any identical provider+model entry
  const seenKeys = new Set();
  const candidates = rawCandidates.filter((c) => {
    const k = `${c.provider}:${c.model}`;
    if (seenKeys.has(k)) return false;
    seenKeys.add(k);
    return true;
  });

  let skipGroqProvider = !(process.env.GROQ_API_KEY || '').trim();
  if (skipGroqProvider) {
    console.warn(`[AIInterviewer][${operation}] GROQ_API_KEY missing; falling back directly to Gemini (${FALLBACK_GEMINI_MODEL}).`);
  }

  const attempts = [];
  let lastError = null;

  for (const cand of candidates) {
    if (cand.provider === 'groq' && skipGroqProvider) {
      attempts.push({ provider: cand.provider, model: cand.model, skipped: true, reason: 'groq_provider_unavailable' });
      continue;
    }

    const maxTries = 2;
    for (let attempt = 1; attempt <= maxTries; attempt++) {
      const t0 = Date.now();
      try {
        const res =
          cand.provider === 'groq'
            ? await callGroqChat({
                model: cand.model,
                systemPrompt,
                userPrompt,
                temperature,
                maxTokens,
                timeoutMs,
              })
            : await callGeminiFallback({
                model: cand.model,
                systemPrompt,
                userPrompt,
                responseSchema: geminiSchema,
                temperature,
                maxOutputTokens: Math.max(maxTokens, 4096),
                timeoutMs,
              });

        const durationMs = Date.now() - t0;

        // Parse JSON unless allowTruncated allows returning raw text for array salvage
        let parsed = null;
        let jsonParseError = null;
        try {
          parsed = parseJsonStrictOrBalanced(res.text);
        } catch (pErr) {
          jsonParseError = pErr;
        }

        if (!parsed && !allowTruncated) {
          throw Object.assign(new Error(`Malformed JSON output from ${cand.model}: ${jsonParseError?.message}`), {
            statusCode: 502,
            classification: { category: 'model_unavailable_or_limited', skipProvider: false, retryableOnce: false },
          });
        }

        console.info(`[AIInterviewer][${operation}] Success`, {
          userId,
          provider: res.provider,
          modelUsed: res.modelUsed,
          role: cand.role,
          durationMs,
          truncated: res.truncated,
          fallbackCount: attempts.length,
        });

        return {
          provider: res.provider,
          modelUsed: res.modelUsed,
          durationMs,
          truncated: res.truncated,
          rawText: res.text,
          parsed,
          attempts,
        };
      } catch (err) {
        const durationMs = Date.now() - t0;
        const cls = err.classification || { category: 'model_unavailable_or_limited', skipProvider: false, retryableOnce: false };

        attempts.push({
          provider: cand.provider,
          model: cand.model,
          attempt,
          statusCode: err.statusCode || 500,
          category: cls.category,
          durationMs,
          message: err.message,
        });

        console.warn(`[AIInterviewer][${operation}] Model attempt failed`, {
          userId,
          provider: cand.provider,
          model: cand.model,
          attempt,
          statusCode: err.statusCode || 500,
          category: cls.category,
          durationMs,
          message: String(err.message || '').slice(0, 180),
        });

        lastError = err;

        if (cls.category === 'application_input_error') {
          throw err;
        }
        if (cls.skipProvider && cand.provider === 'groq') {
          skipGroqProvider = true;
          break;
        }
        if (attempt < maxTries && cls.retryableOnce) {
          await sleep(Math.min(cls.retryAfterMs || 1000, 2500));
          continue;
        }
        break;
      }
    }
  }

  const finalErr = new Error(
    `AI Interviewer could not complete the request after attempting configured models (${attempts
      .map((a) => `${a.model}:${a.statusCode || 'skipped'}`)
      .join(', ')}). ${lastError?.message || 'Please check API keys and free-tier quotas.'}`
  );
  finalErr.statusCode = lastError?.statusCode === 429 ? 429 : 503;
  finalErr.attempts = attempts;
  throw finalErr;
}

module.exports = {
  callInterviewerLLM,
  parseJsonStrictOrBalanced,
  salvageTruncatedJsonObjectsFromArray,
  classifyProviderError,
  getGroqPrimaryModel,
  FALLBACK_QWEN_MODEL,
  FALLBACK_GEMINI_MODEL,
  FALLBACK_GPT_OSS_20B_MODEL,
};
