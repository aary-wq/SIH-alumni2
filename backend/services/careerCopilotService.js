const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_TIMEOUT_MS = 60000;

const VALID_LEVELS = new Set(['Beginner', 'Intermediate', 'Expert']);

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    role: { type: 'STRING' },
    inputType: { type: 'STRING', enum: ['role', 'job_description'] },
    profileType: {
      type: 'STRING',
      enum: ['typical_role_requirements', 'job_description_based'],
    },
    responsibilitiesSummary: {
      type: 'OBJECT',
      properties: {
        overview: { type: 'STRING' },
        mainResponsibilities: { type: 'ARRAY', items: { type: 'STRING' } },
        keyExpectations: { type: 'ARRAY', items: { type: 'STRING' } },
        mandatoryRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
        preferredRequirements: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'overview',
        'mainResponsibilities',
        'keyExpectations',
        'mandatoryRequirements',
        'preferredRequirements',
      ],
    },
    skills: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          description: { type: 'STRING' },
          requiredLevel: {
            type: 'STRING',
            enum: ['Beginner', 'Intermediate', 'Expert'],
          },
          importance: { type: 'INTEGER' },
          importanceReason: { type: 'STRING' },
          requirementType: {
            type: 'STRING',
            enum: ['mandatory', 'preferred'],
          },
          conceptsByLevel: {
            type: 'OBJECT',
            properties: {
              noExperience: { type: 'ARRAY', items: { type: 'STRING' } },
              beginner: { type: 'ARRAY', items: { type: 'STRING' } },
              intermediate: { type: 'ARRAY', items: { type: 'STRING' } },
              expert: { type: 'ARRAY', items: { type: 'STRING' } },
            },
            required: ['noExperience', 'beginner', 'intermediate', 'expert'],
          },
          noExperienceRecommendations: { type: 'ARRAY', items: { type: 'STRING' } },
          beginnerRecommendations: { type: 'ARRAY', items: { type: 'STRING' } },
          intermediateRecommendations: { type: 'ARRAY', items: { type: 'STRING' } },
          expertRecommendations: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: [
          'name',
          'description',
          'requiredLevel',
          'importance',
          'importanceReason',
          'requirementType',
          'conceptsByLevel',
          'noExperienceRecommendations',
          'beginnerRecommendations',
          'intermediateRecommendations',
          'expertRecommendations',
        ],
      },
    },
    overallRoleSummary: { type: 'STRING' },
  },
  required: [
    'role',
    'inputType',
    'profileType',
    'responsibilitiesSummary',
    'skills',
    'overallRoleSummary',
  ],
};

function buildPrompt(inputType, sanitizedInput) {
  const sharedRules = [
    'Proficiency evaluation rules (CRITICAL):',
    '- Independently evaluate the expected requiredLevel ("Beginner", "Intermediate", or "Expert") for every skill based on the actual role complexity and responsibilities.',
    '- Do NOT avoid assigning "Expert" merely to keep the list looking balanced. Assign "Expert" whenever a skill genuinely requires advanced or extensive proficiency for the target profession (for example, core algorithms/architecture/system design/deep language mastery in software roles, or statistical modelling/advanced SQL/analytical synthesis in data analyst roles, or executive strategy/structured problem solving in consulting, depending on the role).',
    '- Do NOT automatically assign "Expert" to every technical skill either; produce a realistic mixture of Beginner, Intermediate, and Expert levels wherever justified by the role.',
    'Importance and classification rules:',
    '- Classify each skill accurately as "mandatory" (genuinely required) or "preferred" (nice-to-have advantage, not essential). Include at least one mandatory skill.',
    '- Assign one integer importance percentage per skill representing relative contribution to the role. Core mandatory skills should generally receive higher weights; preferred skills should generally receive lower weights than essential skills. Do NOT assign equal weights automatically. All skill importance values MUST sum to EXACTLY 100.',
    '- Provide a concise importanceReason explaining why each weight was assigned.',
    'Proficiency-specific recommendations and concepts rules (CRITICAL):',
    '- For EVERY skill, return FOUR genuinely distinct, skill- and role-specific recommendation arrays and FOUR distinct concept arrays inside conceptsByLevel:',
    '  1. noExperienceRecommendations + conceptsByLevel.noExperience: foundational concepts, prerequisites, basic understanding, and beginner-friendly first steps.',
    '  2. beginnerRecommendations + conceptsByLevel.beginner: strengthening fundamentals, practical implementation, and basic problem-solving.',
    '  3. intermediateRecommendations + conceptsByLevel.intermediate: advanced concepts, real-world applications, complex problem-solving, and deeper mastery.',
    '  4. expertRecommendations + conceptsByLevel.expert: advanced specializations, optimization, architecture, complex implementations, and enrichment topics ONLY (NEVER beginner-level advice).',
    '- Every recommendation must specify concrete topics, methods, or tasks for that skill and target profession. Never output generic filler like "Practice more" or "Learn the basics".',
    '- Avoid duplicate skills.',
  ];

  if (inputType === 'role') {
    return [
      'You are an expert career advisor across all technical and non-technical professions worldwide.',
      `Analyze the target job role: "${sanitizedInput}".`,
      'Return ONLY valid JSON matching the schema with:',
      '- inputType: "role"',
      '- profileType: "typical_role_requirements"',
      '- responsibilitiesSummary: { overview: "", mainResponsibilities: [], keyExpectations: [], mandatoryRequirements: [], preferredRequirements: [] }',
      '- skills: 6 to 12 genuinely relevant competencies expected for this profession.',
      'Rules for Option A (Typical Role Requirements):',
      '- Use realistic industry-standard expectations for this profession without assuming a senior position unless specified in the title, and without inventing company-specific requirements.',
      '- Do NOT force software or technical skills into non-technical professions (e.g., consulting, HR, finance, marketing, teaching, operations, design). Include technical and non-technical skills only when actually relevant to the profession.',
      ...sharedRules,
    ].join('\n');
  }

  return [
    'You are an expert career advisor across all technical and non-technical professions worldwide.',
    'Analyze the following job description carefully:',
    '"""',
    sanitizedInput,
    '"""',
    'Return ONLY valid JSON matching the schema with:',
    '- inputType: "job_description"',
    '- profileType: "job_description_based"',
    '- responsibilitiesSummary: plain-language overview of what the employee will do, mainResponsibilities, keyExpectations, mandatoryRequirements, and preferredRequirements (empty array if none mentioned).',
    '- skills: 6 to 14 relevant skills/competencies explicitly mentioned or reasonably implied by the job description.',
    'Rules for Option B (Job Description-Based Requirements):',
    '- Follow the actual job description: distinguish mandatory requirements ("mandatory") from preferred/nice-to-have skills ("preferred"). Do not treat preferred skills as mandatory.',
    '- Determine requiredLevel ("Beginner", "Intermediate", or "Expert") from the expectations explicitly stated or reasonably implied by the job description.',
    '- Include both technical and non-technical skills as appropriate to the job description. Do not add unrelated skills.',
    ...sharedRules,
  ].join('\n');
}

function toCleanStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const s = typeof item === 'string' ? item.trim() : '';
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

function validateAndNormalizeAnalysis(raw, expectedInputType) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('AI response was not a valid JSON object.');
  }

  const role = typeof raw.role === 'string' ? raw.role.trim() : '';
  if (!role) {
    throw new Error('AI response did not include an identified role.');
  }

  if (!Array.isArray(raw.skills) || raw.skills.length === 0) {
    throw new Error('AI response did not include any skills.');
  }

  const seenNames = new Set();
  const skills = [];

  for (const item of raw.skills) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const description = typeof item.description === 'string' ? item.description.trim() : '';
    const requiredLevel = VALID_LEVELS.has(item.requiredLevel) ? item.requiredLevel : null;
    if (!description || !requiredLevel) {
      throw new Error(`AI returned incomplete skill details for "${name}".`);
    }

    const importance = Number(item.importance);
    if (!Number.isFinite(importance) || importance <= 0) {
      throw new Error(`AI returned an invalid importance percentage for "${name}".`);
    }

    const importanceReason =
      typeof item.importanceReason === 'string' && item.importanceReason.trim()
        ? item.importanceReason.trim()
        : 'Reflects relative contribution to this role.';

    const requirementType =
      item.requirementType === 'preferred' ? 'preferred' : 'mandatory';

    const noExperienceRecommendations = toCleanStringArray(item.noExperienceRecommendations);
    const beginnerRecommendations = toCleanStringArray(item.beginnerRecommendations);
    const intermediateRecommendations = toCleanStringArray(item.intermediateRecommendations);
    const expertRecommendations = toCleanStringArray(item.expertRecommendations);

    if (
      noExperienceRecommendations.length === 0 ||
      beginnerRecommendations.length === 0 ||
      intermediateRecommendations.length === 0 ||
      expertRecommendations.length === 0
    ) {
      throw new Error(
        `AI did not provide proficiency-specific recommendations across all 4 levels for "${name}".`
      );
    }

    const rawConcepts =
      item.conceptsByLevel && typeof item.conceptsByLevel === 'object'
        ? item.conceptsByLevel
        : {};
    const conceptsByLevel = {
      noExperience: toCleanStringArray(rawConcepts.noExperience),
      beginner: toCleanStringArray(rawConcepts.beginner),
      intermediate: toCleanStringArray(rawConcepts.intermediate),
      expert: toCleanStringArray(rawConcepts.expert),
    };

    if (
      conceptsByLevel.noExperience.length === 0 ||
      conceptsByLevel.beginner.length === 0 ||
      conceptsByLevel.intermediate.length === 0 ||
      conceptsByLevel.expert.length === 0
    ) {
      throw new Error(
        `AI did not provide learning concepts across all 4 levels for "${name}".`
      );
    }

    skills.push({
      name,
      description,
      requiredLevel,
      importance: Math.round(importance),
      importanceReason,
      requirementType,
      conceptsByLevel,
      noExperienceRecommendations,
      beginnerRecommendations,
      intermediateRecommendations,
      expertRecommendations,
    });
  }

  if (skills.length < 3) {
    throw new Error('AI response contained too few valid skills to perform an analysis.');
  }

  if (!skills.some((s) => s.requirementType === 'mandatory')) {
    throw new Error('AI response did not include any mandatory skills.');
  }

  const totalImportance = skills.reduce((sum, s) => sum + s.importance, 0);
  if (totalImportance !== 100) {
    // Allow minor integer rounding drift (±2%) from the model and adjust the highest-weight skill;
    // reject wildly invalid totals so broken responses are not silently masked.
    if (Math.abs(totalImportance - 100) <= 2) {
      let maxIdx = 0;
      for (let i = 1; i < skills.length; i++) {
        if (skills[i].importance > skills[maxIdx].importance) maxIdx = i;
      }
      const adjusted = skills[maxIdx].importance + (100 - totalImportance);
      if (adjusted <= 0) {
        throw new Error('AI importance percentages could not be normalized to 100%.');
      }
      skills[maxIdx].importance = adjusted;
    } else {
      throw new Error(`AI importance percentages summed to ${totalImportance}% instead of 100%.`);
    }
  }

  const rs =
    raw.responsibilitiesSummary && typeof raw.responsibilitiesSummary === 'object'
      ? raw.responsibilitiesSummary
      : {};

  const responsibilitiesSummary =
    expectedInputType === 'job_description'
      ? {
          overview: typeof rs.overview === 'string' ? rs.overview.trim() : '',
          mainResponsibilities: toCleanStringArray(rs.mainResponsibilities),
          keyExpectations: toCleanStringArray(rs.keyExpectations),
          mandatoryRequirements: toCleanStringArray(rs.mandatoryRequirements),
          preferredRequirements: toCleanStringArray(rs.preferredRequirements),
        }
      : {
          overview: '',
          mainResponsibilities: [],
          keyExpectations: [],
          mandatoryRequirements: [],
          preferredRequirements: [],
        };

  const overallRoleSummary =
    typeof raw.overallRoleSummary === 'string' && raw.overallRoleSummary.trim()
      ? raw.overallRoleSummary.trim()
      : `${role} requires balanced readiness across the identified core competencies.`;

  return {
    role,
    inputType: expectedInputType,
    profileType:
      expectedInputType === 'job_description'
        ? 'job_description_based'
        : 'typical_role_requirements',
    responsibilitiesSummary,
    skills,
    overallRoleSummary,
  };
}

function extractJsonText(geminiPayload) {
  const parts = geminiPayload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error('Gemini returned an empty response.');
  }
  const text = parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  if (!text) {
    throw new Error('Gemini response did not contain JSON text.');
  }

  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  return JSON.parse(cleaned);
}

function getConfiguredGeminiModel() {
  const configured = (process.env.GEMINI_MODEL || '').trim();
  return configured || DEFAULT_GEMINI_MODEL;
}

/**
 * Executes exactly ONE Gemini API request for Career Co-Pilot analysis.
 */
async function analyzeCareerWithGemini({ inputType, inputText, userId = 'anonymous' }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('Career Co-Pilot AI service is not configured on the server.');
    err.statusCode = 503;
    throw err;
  }

  const model = getConfiguredGeminiModel();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const prompt = buildPrompt(inputType, inputText);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  const startedAt = Date.now();
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
      signal: controller.signal,
    });
  } catch (networkErr) {
    clearTimeout(timeout);
    if (networkErr && networkErr.name === 'AbortError') {
      const err = new Error('AI analysis timed out. Please try again.');
      err.statusCode = 504;
      throw err;
    }
    const err = new Error('Unable to reach Gemini AI service. Please try again later.');
    err.statusCode = 502;
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  const durationMs = Date.now() - startedAt;

  if (!response.ok) {
    let apiErrorMsg = '';
    try {
      const errJson = await response.json();
      apiErrorMsg = errJson?.error?.message || '';
    } catch (_) {}

    console.warn('[CareerCopilot] Gemini API non-OK response', {
      userId,
      model,
      status: response.status,
      durationMs,
    });

    if (response.status === 429) {
      const err = new Error('AI rate limit or quota exceeded. Please try again later or check your Gemini API project quota.');
      err.statusCode = 429;
      throw err;
    }
    if (response.status === 401 || response.status === 403) {
      const err = new Error('AI service authentication failed. Please check server Gemini API configuration.');
      err.statusCode = 502;
      throw err;
    }
    const err = new Error(apiErrorMsg ? `AI analysis failed (${response.status}): ${apiErrorMsg}` : `AI analysis failed with status ${response.status}.`);
    err.statusCode = 502;
    throw err;
  }

  let payload;
  try {
    payload = await response.json();
  } catch (_) {
    const err = new Error('Failed to parse response from Gemini AI.');
    err.statusCode = 502;
    throw err;
  }

  let parsedJson;
  try {
    parsedJson = extractJsonText(payload);
  } catch (parseErr) {
    const err = new Error(parseErr.message || 'AI returned malformed JSON.');
    err.statusCode = 502;
    throw err;
  }

  let validated;
  try {
    validated = validateAndNormalizeAnalysis(parsedJson, inputType);
  } catch (valErr) {
    const err = new Error(valErr.message || 'AI returned an incomplete analysis.');
    err.statusCode = 502;
    throw err;
  }

  console.log('[CareerCopilot] Gemini single-call analysis succeeded', {
    userId,
    model,
    inputType,
    inputLength: inputText.length,
    role: validated.role,
    skillCount: validated.skills.length,
    geminiCalls: 1,
    durationMs,
  });

  return validated;
}

module.exports = {
  analyzeCareerWithGemini,
  validateAndNormalizeAnalysis,
  getConfiguredGeminiModel,
  buildPrompt,
  RESPONSE_SCHEMA,
  DEFAULT_GEMINI_MODEL,
};
