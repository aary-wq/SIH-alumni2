import fs from 'fs';
import path from 'path';

export interface PostInput {
  _id?: string;
  content: string;
  category?: string;
  imageUrl?: string;
  eventDetails?: {
    title?: string;
    venue?: string;
    description?: string;
  };
  locationDetails?: {
    placeName?: string;
  };
  feeling?: string;
}

export interface AnalyzedPostResult {
  title: string;
  summary: string;
  sentiment: 'Positive' | 'Neutral' | 'Negative';
  keyTopics: string[];
  confidence: number;
  analysisSource: 'huggingface_3model' | 'hybrid' | 'local_fallback';
}

const HF_ROUTER_BASE = 'https://router.huggingface.co/hf-inference/models';
const BART_SUMMARIZER_MODEL = 'facebook/bart-large-cnn';
const BART_MNLI_TOPIC_MODEL = 'facebook/bart-large-mnli';
const ROBERTA_SENTIMENT_MODEL = 'cardiffnlp/twitter-roberta-base-sentiment-latest';

// Descriptive GradNet domain labels for zero-shot classification (used with multi_label: true)
export const TOPIC_CANDIDATE_LABELS = [
  'Career Milestone',
  'Job Placement & Recruitment',
  'Internship Experience',
  'Interview Experience',
  'Software Development',
  'Cloud Computing & DevOps',
  'Artificial Intelligence & Data',
  'Database & Backend Systems',
  'Coding Competition & Hackathon',
  'Academic Achievement',
  'Community & Networking',
  'Alumni Mentorship',
  'Personal Growth & Consistency',
  'Learning from Failure',
  'Project Showcase',
  'Event Announcement',
];

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
  'from', 'up', 'about', 'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does',
  'did', 'will', 'would', 'should', 'can', 'could', 'may', 'might', 'must', 'this', 'that',
  'these', 'those', 'it', 'its', 'they', 'them', 'their', 'we', 'our', 'you', 'your', 'my',
  'me', 'i', 'im', 'i\'m', 'who', 'what', 'when', 'where', 'why', 'how', 'which', 'than',
  'then', 'so', 'if', 'just', 'only', 'also', 'very', 'more', 'most', 'not', 'no', 'as',
  'one', 'two', 'many', 'some', 'such', 'there', 'here', 'every', 'all', 'each', 'even',
  'keep', 'make', 'made', 'get', 'got', 'going', 'part', 'way', 'things', 'something',
]);

let cachedFileHfKey: string | null | undefined = undefined;

export function getHuggingFaceApiKey(): string | null {
  const direct = (process.env.HUGGINGFACE_API_KEY || process.env.HF_TOKEN || '').trim();
  if (direct && !direct.includes('your_huggingface_api_key')) {
    return direct;
  }

  if (cachedFileHfKey !== undefined) return cachedFileHfKey;

  // Convenience lookup in backend/.env or Story_teller/.env.local if Next.js wasn't started with it
  for (const relPath of ['.env.local', 'backend/.env', 'Story_teller/.env.local']) {
    try {
      const fullPath = path.join(process.cwd(), relPath);
      if (fs.existsSync(fullPath)) {
        const raw = fs.readFileSync(fullPath, 'utf8');
        const match = raw.match(/^(?:HUGGINGFACE_API_KEY|HF_TOKEN)\s*=\s*([^\r\n#]+)/m);
        const val = match?.[1]?.trim().replace(/^["']|["']$/g, '');
        if (val && !val.includes('your_huggingface_api_key')) {
          cachedFileHfKey = val;
          return cachedFileHfKey;
        }
      }
    } catch {
      // ignore missing/unreadable files
    }
  }

  cachedFileHfKey = null;
  return null;
}

/**
 * Strips emojis and control noise while preserving standard English punctuation,
 * apostrophes, colons, slashes, and tech terms (e.g. C++, Node.js, I'm, SGPA 9.1).
 */
export function cleanPostText(raw: string): { explicitTitle: string | null; body: string } {
  const normalizedNewlines = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/[ \t]+/g, ' ');

  const lines = normalizedNewlines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let explicitTitle: string | null = null;
  const bodyLines: string[] = [];

  lines.forEach((line, idx) => {
    if (idx === 0) {
      const titleMatch = line.match(/^(?:title|heading|subject)\s*[:\-]\s*(.+)$/i);
      if (titleMatch && titleMatch[1].trim().length >= 3 && titleMatch[1].trim().length <= 120) {
        explicitTitle = titleMatch[1].trim().replace(/[.!?]+$/, '');
        return;
      }
    }
    bodyLines.push(line);
  });

  const rawBody = bodyLines.length > 0 ? bodyLines.join('\n') : lines.join('\n');
  const body = rawBody
    .replace(/\n{2,}/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return { explicitTitle, body };
}

function isGibberishOrEmpty(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 2) {
    // Detect random consonant mash such as "fngbeslakbfvfals"
    const alphaWords = words.map((w) => w.toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean);
    if (
      alphaWords.length === 1 &&
      alphaWords[0].length >= 7 &&
      (/[bcdfghjklmnpqrstvwxz]{5,}/.test(alphaWords[0]) || !/[aeiouy]/.test(alphaWords[0]))
    ) {
      return true;
    }
  }
  return false;
}

function splitSentences(text: string): string[] {
  const blocks = text
    .split(/\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const block of blocks) {
    const parts = block.match(/[^.!?]+(?:[.!?]+|$)/g) || [block];
    for (const p of parts) {
      const cleaned = p.trim();
      if (cleaned.length > 0) out.push(cleaned);
    }
  }
  return out;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

async function callHuggingFaceModel<T = any>(
  modelId: string,
  payload: Record<string, any>,
  apiKey: string,
  timeoutMs = 22000
): Promise<T> {
  const url = `${HF_ROUTER_BASE}/${modelId}`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }

      if (res.status === 503 && attempt === 1) {
        const waitSec = Number(parsed?.estimated_time || 2);
        if (Number.isFinite(waitSec) && waitSec <= 5) {
          await new Promise((r) => setTimeout(r, Math.max(1000, Math.round(waitSec * 1000))));
          continue;
        }
      }

      if (!res.ok) {
        throw new Error(`HF ${modelId} HTTP ${res.status}: ${parsed?.error || rawText.slice(0, 140)}`);
      }

      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`HF ${modelId} failed after retry.`);
}

// ---------------------------------------------------------------------------
// 1. BART SUMMARIZATION + MEANINGFUL MULTI-PARAGRAPH FALLBACK
// ---------------------------------------------------------------------------

function normalizeCompare(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Checks whether a candidate summary merely reproduced the exact opening sentences
 * when the original post has substantive content beyond those opening lines.
 */
function isVerbatimOpeningCopy(summary: string, originalBody: string): boolean {
  const origSents = splitSentences(originalBody);
  if (origSents.length <= 2) return false;

  const normSummary = normalizeCompare(summary);
  const openingTwo = normalizeCompare(origSents.slice(0, 2).join(' '));
  if (!normSummary || !openingTwo) return false;

  return normSummary === openingTwo || (openingTwo.length > 40 && normSummary.startsWith(openingTwo));
}

function summarizeShortPost(body: string, post: PostInput, explicitTitle: string | null): string {
  const clean = body.trim().replace(/[.!?]+$/, '');
  if (isGibberishOrEmpty(clean)) {
    return clean
      ? `Brief unclassified post without descriptive details ("${clean}").`
      : 'Brief empty post update.';
  }

  if (explicitTitle && wordCount(clean) < 5) {
    return `${explicitTitle}.`;
  }

  // Preserve short posts accurately without padding unrelated filler
  const eventPrefix =
    post.category === 'event' && !/\b(event|session|workshop|meetup|webinar)\b/i.test(clean)
      ? 'Shared an event post about '
      : post.category === 'location' && post.locationDetails?.placeName
      ? `Check-in at ${post.locationDetails.placeName}: `
      : 'Shared a brief update: ';

  const formatted = clean.charAt(0).toLowerCase() + clean.slice(1);
  if (wordCount(clean) <= 6) {
    return `${eventPrefix}${formatted}.`;
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1) + '.';
}

/**
 * Multi-paragraph extractive centrality + positional coverage summarizer.
 * Used ONLY when BART API is unavailable or unconfigured — intentionally avoids copying
 * just sentences[0..1] verbatim or appending generic motivational boilerplate.
 */
export function synthesizeMeaningfulFallbackSummary(
  body: string,
  post: PostInput,
  explicitTitle: string | null
): string {
  const wc = wordCount(body);
  if (wc < 28) {
    return summarizeShortPost(body, post, explicitTitle);
  }

  const sentences = splitSentences(body);
  if (sentences.length <= 2) {
    const joined = sentences.join(' ').trim();
    return joined.endsWith('.') || joined.endsWith('!') || joined.endsWith('?') ? joined : `${joined}.`;
  }

  // Compute global TF term weights across the complete post
  const termFreq = new Map<string, number>();
  const allTokens = body
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  for (const tok of allTokens) {
    termFreq.set(tok, (termFreq.get(tok) || 0) + 1);
  }

  const totalSents = sentences.length;
  const scored = sentences.map((sent, idx) => {
    const words = sent
      .toLowerCase()
      .replace(/[^a-z0-9+#.\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t));

    // Down-weight ultra-short rhetorical hook lines (< 7 words) so essays don't collapse to slogans
    const swc = wordCount(sent);
    if (swc < 6 && totalSents >= 5) {
      return { sent, idx, score: -1 };
    }

    const tfSum = words.reduce((acc, w) => acc + (termFreq.get(w) || 0), 0);
    const avgTf = words.length > 0 ? tfSum / Math.sqrt(words.length) : 0;

    // Reward concrete entity/role/action signals & thematic thesis statements
    const concreteBonus =
      (/\b(joined|responsible|built|developed|led|achieved|mentoring|community|consistency|technology|career|skills|learning|failure|growth|project|internship|interview|opportunity|recommend)\b/i.test(
        sent
      )
        ? 1.8
        : 0) +
      (/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/.test(sent.slice(1)) ? 0.6 : 0);

    // Slight positional coverage across sections without locking strictly onto idx=0..1
    const section = idx < totalSents * 0.34 ? 'early' : idx < totalSents * 0.72 ? 'middle' : 'late';
    return { sent, idx, section, score: avgTf + concreteBonus };
  });

  // For multi-section posts (>= 6 sentences), pick top non-slogan sentence from distinct sections!
  const chosen: typeof scored = [];
  if (totalSents >= 6) {
    for (const sec of ['early', 'middle', 'late']) {
      const candidates = scored
        .filter((s) => s.section === sec && s.score > 0)
        .sort((a, b) => b.score - a.score);
      if (candidates.length > 0) {
        chosen.push(candidates[0]);
      }
    }
  } else {
    // For medium posts (3-5 sentences), pick top 2 distinct informative sentences in original order
    const ranked = scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2)
      .sort((a, b) => a.idx - b.idx);
    chosen.push(...ranked);
  }

  // Fallback safeguard if all short-filtered
  if (chosen.length === 0) {
    chosen.push(
      ...sentences
        .map((sent, idx) => ({ sent, idx, score: wordCount(sent) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .sort((a, b) => a.idx - b.idx)
    );
  }

  let combined = chosen
    .map((c) => c.sent.replace(/\s+/g, ' ').trim())
    .map((s) => (/[.!?]$/.test(s) ? s : `${s}.`))
    .join(' ');

  // Condense cleanly if over ~95 words while keeping opening + closing takeaways
  const combinedSents = splitSentences(combined);
  if (wordCount(combined) > 95 && combinedSents.length > 2) {
    combined = `${combinedSents[0]} ${combinedSents[combinedSents.length - 1]}`;
  }
  return combined.trim();
}

async function runSingleBartPass(text: string, apiKey: string): Promise<string> {
  const wc = wordCount(text);
  const minLength = Math.max(18, Math.min(50, Math.round(wc * 0.22)));
  const maxLength = Math.max(minLength + 20, Math.min(130, Math.round(wc * 0.45)));

  const result = await callHuggingFaceModel<any>(
    BART_SUMMARIZER_MODEL,
    {
      inputs: text,
      parameters: {
        min_length: minLength,
        max_length: maxLength,
        do_sample: false,
        num_beams: 4,
        length_penalty: 1.4,
        no_repeat_ngram_size: 3,
        truncation: true,
      },
      options: { wait_for_model: true },
    },
    apiKey
  );

  const summaryText = Array.isArray(result)
    ? result[0]?.summary_text
    : result?.summary_text;

  if (!summaryText || typeof summaryText !== 'string' || !summaryText.trim()) {
    throw new Error('BART returned empty or invalid summary_text.');
  }

  return summaryText.trim();
}

export async function summarizeWithBartPipeline(
  body: string,
  post: PostInput,
  explicitTitle: string | null,
  apiKey: string | null
): Promise<{ summary: string; usedBart: boolean }> {
  const wc = wordCount(body);

  // Short posts (< 35 words) don't need BART expansion/hallucination
  if (wc < 35 || isGibberishOrEmpty(body)) {
    return {
      summary: summarizeShortPost(body, post, explicitTitle),
      usedBart: Boolean(apiKey), // short-circuit safely by design
    };
  }

  if (!apiKey) {
    return {
      summary: synthesizeMeaningfulFallbackSummary(body, post, explicitTitle),
      usedBart: false,
    };
  }

  try {
    const words = body.split(/\s+/).filter(Boolean);
    let rawBart = '';

    if (words.length <= 520) {
      rawBart = await runSingleBartPass(body, apiKey);
    } else {
      // Chunk lengthy posts balanced into <= 420-word segments so middle/late insights aren't truncated
      const midpoint = Math.floor(words.length / 2);
      const chunk1 = words.slice(0, midpoint).join(' ');
      const chunk2 = words.slice(midpoint).join(' ');
      const [s1, s2] = await Promise.all([
        runSingleBartPass(chunk1, apiKey),
        runSingleBartPass(chunk2, apiKey),
      ]);
      const combined = `${s1} ${s2}`.replace(/\s+/g, ' ').trim();
      rawBart = wordCount(combined) > 130 ? await runSingleBartPass(combined, apiKey) : combined;
    }

    // Ensure complete ending sentence & reject verbatim opening copy if better synthesis exists
    let cleanBart = rawBart.replace(/\s+/g, ' ').trim();
    if (!/[.!?]$/.test(cleanBart)) {
      const lastPunct = Math.max(cleanBart.lastIndexOf('.'), cleanBart.lastIndexOf('!'), cleanBart.lastIndexOf('?'));
      cleanBart = lastPunct > 25 ? cleanBart.slice(0, lastPunct + 1) : `${cleanBart}.`;
    }

    if (isVerbatimOpeningCopy(cleanBart, body)) {
      const synthesized = synthesizeMeaningfulFallbackSummary(body, post, explicitTitle);
      if (synthesized && !isVerbatimOpeningCopy(synthesized, body)) {
        cleanBart = synthesized;
      }
    }

    return { summary: cleanBart, usedBart: true };
  } catch (err) {
    console.warn('[StoryTimeline] BART summarization failed, using extractive fallback:', (err as Error).message);
    return {
      summary: synthesizeMeaningfulFallbackSummary(body, post, explicitTitle),
      usedBart: false,
    };
  }
}

// ---------------------------------------------------------------------------
// 2. BART-MNLI TOPIC CLASSIFICATION
// ---------------------------------------------------------------------------

const TOPIC_EVIDENCE_PATTERNS: { label: string; patterns: RegExp[] }[] = [
  { label: 'Career Milestone', patterns: [/\b(joined|new role|full[- ]?time|promoted|promotion|offered|offer letter|started working)\b/i] },
  { label: 'Job Placement & Recruitment', patterns: [/\b(hiring|placed|placement|package|lpa|recruiter|job opportunity|application|job)\b/i] },
  { label: 'Internship Experience', patterns: [/\b(internship|intern|interned|stipend)\b/i] },
  { label: 'Interview Experience', patterns: [/\b(interview|rounds?|coding test|technical round|hr round)\b/i] },
  { label: 'Software Development', patterns: [/\b(software developer|software engineer|bugs?|features?|applications?|programming|coding|version control|git|react|node|python|java|system reliability)\b/i] },
  { label: 'Cloud Computing & DevOps', patterns: [/\b(aws|amazon web services|azure|microsoft azure|gcp|google cloud|cloud computing|docker|kubernetes|devops|ci\/cd)\b/i] },
  { label: 'Artificial Intelligence & Data', patterns: [/\b(artificial intelligence|\bai\b|machine learning|data science|robotics|deep learning|nlp|analytics)\b/i] },
  { label: 'Database & Backend Systems', patterns: [/\b(database|sql|mongodb|postgres|backend|microservices|api|performance and reliability)\b/i] },
  { label: 'Coding Competition & Hackathon', patterns: [/\b(hackathon|code-?a-?thon|coding competition|competitive programming|leaderboard)\b/i] },
  { label: 'Academic Achievement', patterns: [/\b(sgpa|cgpa|semester|examination|college|educational institutions|university|graduation|degree)\b/i] },
  { label: 'Community & Networking', patterns: [/\b(community|communities|network|networking|connecting|relationships|exchange knowledge|collaborate|collaboration)\b/i] },
  { label: 'Alumni Mentorship', patterns: [/\b(alumni|mentor|mentoring|mentorship|guidance|advice|graduates sharing)\b/i] },
  { label: 'Personal Growth & Consistency', patterns: [/\b(consistency|motivation|mindset|comfort zone|small steps|self-improvement|career development|career growth|professional growth)\b/i] },
  { label: 'Learning from Failure', patterns: [/\b(failure|fail|rejected|mistakes|struggles|setbacks|experimentation|learn from failures)\b/i] },
  { label: 'Project Showcase', patterns: [/\b(project|projects|built|building|solution|product|prototype)\b/i] },
  { label: 'Event Announcement', patterns: [/\b(session|workshop|webinar|seminar|meetup|conference|talk)\b/i] },
];

export function classifyTopicsLocalFallback(text: string, post: PostInput): string[] {
  if (isGibberishOrEmpty(text)) return ['General Update'];

  const fullText = [
    text,
    post.eventDetails?.title || '',
    post.eventDetails?.description || '',
    post.locationDetails?.placeName || '',
  ]
    .filter(Boolean)
    .join(' ');

  const hits: { label: string; score: number }[] = [];
  for (const entry of TOPIC_EVIDENCE_PATTERNS) {
    let matches = 0;
    for (const re of entry.patterns) {
      const found = fullText.match(new RegExp(re.source, 'gi'));
      if (found) matches += found.length;
    }
    if (matches > 0) {
      hits.push({ label: entry.label, score: matches });
    }
  }

  if (post.category === 'event' && !hits.some((h) => h.label === 'Event Announcement' || h.label === 'Coding Competition & Hackathon')) {
    hits.push({ label: 'Event Announcement', score: 0.5 });
  }

  hits.sort((a, b) => b.score - a.score);
  if (hits.length > 0) {
    return hits.slice(0, 4).map((h) => h.label);
  }

  return ['General Update'];
}

export async function classifyTopicsWithMnli(
  textForClassification: string,
  post: PostInput,
  apiKey: string | null
): Promise<{ keyTopics: string[]; usedMnli: boolean }> {
  if (isGibberishOrEmpty(textForClassification)) {
    return { keyTopics: ['General Update'], usedMnli: Boolean(apiKey) };
  }

  if (!apiKey) {
    return {
      keyTopics: classifyTopicsLocalFallback(textForClassification, post),
      usedMnli: false,
    };
  }

  try {
    const truncatedInput = textForClassification.slice(0, 1800);
    const result = await callHuggingFaceModel<any>(
      BART_MNLI_TOPIC_MODEL,
      {
        inputs: truncatedInput,
        parameters: {
          candidate_labels: TOPIC_CANDIDATE_LABELS,
          multi_label: true,
        },
        options: { wait_for_model: true },
      },
      apiKey
    );

    if (result && Array.isArray(result.labels) && Array.isArray(result.scores)) {
      const pairs = result.labels
        .map((label: string, i: number) => ({ label, score: Number(result.scores[i] || 0) }))
        .sort((a: any, b: any) => b.score - a.score);

      const strong = pairs.filter((p: any) => p.score >= 0.42).slice(0, 4);
      const selected = strong.length > 0 ? strong : pairs.filter((p: any) => p.score >= 0.25).slice(0, 2);

      if (selected.length > 0) {
        return {
          keyTopics: selected.map((s: any) => s.label),
          usedMnli: true,
        };
      }
    }

    throw new Error('BART-MNLI returned invalid label/score arrays.');
  } catch (err) {
    console.warn('[StoryTimeline] BART-MNLI classification failed, using fallback:', (err as Error).message);
    return {
      keyTopics: classifyTopicsLocalFallback(textForClassification, post),
      usedMnli: false,
    };
  }
}

// ---------------------------------------------------------------------------
// 3. ROBERTA SENTIMENT ANALYSIS + CONSISTENT LOCAL FALLBACK
// ---------------------------------------------------------------------------

function normalizeSentimentLabel(rawLabel: string): 'Positive' | 'Neutral' | 'Negative' {
  const low = String(rawLabel || '').toLowerCase();
  if (low.includes('pos') || low === 'label_2') return 'Positive';
  if (low.includes('neg') || low === 'label_0') return 'Negative';
  return 'Neutral';
}

function buildRepresentativeSentimentWindow(text: string): string {
  const clean = text.trim();
  if (clean.length <= 1500) return clean;
  // RoBERTa supports 512 tokens (~1600-2000 chars); preserve opening + middle + closing conclusion
  return `${clean.slice(0, 500)}\n...\n${clean.slice(Math.floor(clean.length * 0.45), Math.floor(clean.length * 0.45) + 450)}\n...\n${clean.slice(-550)}`;
}

export function analyzeSentimentLocalFallback(text: string): {
  sentiment: 'Positive' | 'Neutral' | 'Negative';
  confidence: number;
} {
  if (isGibberishOrEmpty(text)) {
    return { sentiment: 'Neutral', confidence: 0.75 };
  }

  const positiveWords = new Set([
    'excited', 'happy', 'grateful', 'proud', 'amazing', 'excellent', 'successful', 'achievement',
    'achievements', 'wonderful', 'fantastic', 'great', 'love', 'thrilled', 'accomplished',
    'motivated', 'progress', 'opportunities', 'opportunity', 'strong', 'stronger', 'growth',
    'support', 'meaningful', 'purpose', 'celebrate', 'believe', 'improving', 'hands-on',
    'reliability', 'smoothly', 'joined', 'confidence', 'collaborate', 'collaboration', 'win', 'won',
  ]);
  const negativeWords = new Set([
    'disappointed', 'sad', 'frustrated', 'frustrating', 'failed', 'failing', 'struggling',
    'terrible', 'awful', 'worst', 'horrible', 'regret', 'unfair', 'unemployed', 'burnt',
    'burnout', 'hopeless', 'overwhelmed', 'rejected', 'rejection', 'bad', 'broken', 'stuck',
  ]);
  const negations = new Set(['not', 'never', 'no', 'dont', "don't", 'without', 'hardly', 'isnt', "isn't"]);

  // Weight constructive/solution phrases cleanly so essays discussing learning from failure
  // aren't falsely marked Negative just because the noun "failure" appeared
  const sents = splitSentences(text);
  let netScore = 0;

  sents.forEach((sent, idx) => {
    const sentWeight = idx >= sents.length * 0.6 ? 1.25 : 1.0; // conclusion carries slightly more tone weight
    const tokens = sent.toLowerCase().replace(/[^a-z0-9'\-\s]/g, ' ').split(/\s+/).filter(Boolean);

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const prevNegated = i > 0 && negations.has(tokens[i - 1]);
      if (positiveWords.has(tok)) {
        netScore += (prevNegated ? -1.0 : 1.0) * sentWeight;
      } else if (negativeWords.has(tok)) {
        // Check constructive framing ("learning from failure leads to progress", "not afraid of failure")
        const constructiveFrame = /\b(learn(?:ing)?\s+from\s+failure|teaches\s+us|leads\s+to\s+progress|not\s+signs|step\s+outside|turns?\b.*\bopportunity)\b/i.test(sent);
        if (!constructiveFrame && !prevNegated) {
          netScore -= 1.15 * sentWeight;
        }
      }
    }
  });

  if (netScore >= 1.5) return { sentiment: 'Positive', confidence: 0.84 };
  if (netScore <= -1.2) return { sentiment: 'Negative', confidence: 0.83 };
  return { sentiment: 'Neutral', confidence: 0.78 };
}

export async function analyzeSentimentWithRoberta(
  text: string,
  apiKey: string | null
): Promise<{ sentiment: 'Positive' | 'Neutral' | 'Negative'; confidence: number; usedRoberta: boolean }> {
  if (isGibberishOrEmpty(text)) {
    return { sentiment: 'Neutral', confidence: 0.75, usedRoberta: Boolean(apiKey) };
  }

  if (!apiKey) {
    const local = analyzeSentimentLocalFallback(text);
    return { ...local, usedRoberta: false };
  }

  try {
    const windowText = buildRepresentativeSentimentWindow(text);
    const result = await callHuggingFaceModel<any>(
      ROBERTA_SENTIMENT_MODEL,
      {
        inputs: windowText,
        parameters: { truncation: true },
        options: { wait_for_model: true },
      },
      apiKey
    );

    const candidateList = Array.isArray(result?.[0]) ? result[0] : Array.isArray(result) ? result : null;
    if (candidateList && candidateList.length > 0) {
      const sorted = [...candidateList]
        .filter((item) => item && typeof item.label === 'string')
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

      if (sorted.length > 0) {
        return {
          sentiment: normalizeSentimentLabel(sorted[0].label),
          confidence: Math.round(Number(sorted[0].score || 0.85) * 100) / 100,
          usedRoberta: true,
        };
      }
    }

    throw new Error('RoBERTa returned invalid sentiment payload.');
  } catch (err) {
    console.warn('[StoryTimeline] RoBERTa sentiment failed, using fallback:', (err as Error).message);
    const local = analyzeSentimentLocalFallback(text);
    return { ...local, usedRoberta: false };
  }
}

// ---------------------------------------------------------------------------
// 4. POST-SPECIFIC DESCRIPTIVE HEADINGS & CROSS-MODEL CONSISTENCY
// ---------------------------------------------------------------------------

const PRESERVED_BRAND_CASING: Record<string, string> = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  devops: 'DevOps',
  github: 'GitHub',
  gitlab: 'GitLab',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  nodejs: 'Node.js',
  'node.js': 'Node.js',
  nextjs: 'Next.js',
  'next.js': 'Next.js',
  graphql: 'GraphQL',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  novatech: 'NovaTech',
  macos: 'macOS',
};

function capitalizeSubToken(sub: string, allowMinor: boolean, minorWords: Set<string>): string {
  const cleanPunct = sub.match(/^([^A-Za-z0-9]*)([A-Za-z0-9.+#]+)([^A-Za-z0-9]*)$/);
  if (!cleanPunct) return sub;
  const [, pre, core, post] = cleanPunct;
  const lower = core.toLowerCase();
  if (PRESERVED_BRAND_CASING[lower]) return `${pre}${PRESERVED_BRAND_CASING[lower]}${post}`;
  if (/^(AWS|SQL|AI|ML|DSA|API|IT|HR|UI|UX|LPA|SGPA|CGPA|SBT|JWT)$/i.test(core)) {
    return `${pre}${core.toUpperCase()}${post}`;
  }
  if (allowMinor && minorWords.has(lower)) return `${pre}${lower}${post}`;
  return `${pre}${core.charAt(0).toUpperCase() + core.slice(1)}${post}`;
}

function toTitleCasePhrase(raw: string): string {
  const minorWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with']);
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((w, idx) => {
      if (w.includes('-')) {
        return w
          .split('-')
          .map((part, pIdx) => capitalizeSubToken(part, idx > 0 && pIdx > 0, minorWords))
          .join('-');
      }
      return capitalizeSubToken(w, idx > 0, minorWords);
    })
    .join(' ');
}

function buildGrammaticalHeadline(sentence: string): string {
  const cleaned = sentence
    .replace(/^(?:overall|basically|personally|honestly|in short|in summary|ultimately|essentially),?\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  if (!cleaned) return '';

  // Split at major clause transition only when the lead clause is substantive (>= 4 words)
  const clauseDelims = [/\s+—\s+/, /;\s+/, /\s+(?:because|which)\s+/i, /\s+I\s+(?:was|am|feel)\s+/i];
  let working = cleaned;
  for (const delim of clauseDelims) {
    const parts = working.split(delim);
    if (parts.length > 1 && wordCount(parts[0]) >= 4 && wordCount(parts[0]) <= 10) {
      working = parts[0].trim();
      break;
    }
  }

  let tokens = working.split(/\s+/).filter(Boolean).slice(0, 8);
  const trailingDangling = new Set([
    'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or',
    'the', 'to', 'with', 'without', 'while', 'that', 'which', 'who', 'where', 'when',
    'conducting', 'offering', 'providing', 'using', 'including', 'focusing', 'building',
    'creating', 'improving', 'working', 'having', 'simply', 'very', 'also',
  ]);

  // Avoid stopping partway through a newly opened comma item (e.g. "..., conducting")
  while (tokens.length > 4) {
    const last = tokens[tokens.length - 1].toLowerCase().replace(/[^a-z]/g, '');
    const prevEndsComma = /[,;:]$/.test(tokens[tokens.length - 2] || '');
    if (trailingDangling.has(last) || (prevEndsComma && tokens.length >= 6 && !/[.!?,]$/.test(tokens[tokens.length - 1]))) {
      tokens.pop();
    } else {
      break;
    }
  }

  const joined = tokens.join(' ').replace(/[,;:\-]+$/, '').trim();
  return joined ? toTitleCasePhrase(joined) : '';
}

export function generatePostSpecificHeading(
  explicitTitle: string | null,
  body: string,
  summary: string,
  keyTopics: string[],
  post: PostInput
): string {
  // 1. Honor author-supplied Title line when present
  if (explicitTitle && explicitTitle.length >= 4) {
    return explicitTitle.slice(0, 90);
  }

  if (isGibberishOrEmpty(body)) {
    return 'Brief Unclassified Post';
  }

  const cleanWords = body.replace(/[.!?]+$/, '').trim().split(/\s+/).filter(Boolean);

  // 2. Event title paired with concise body context so broad event tags (e.g. "cloud") stay specific & unique
  if (post.category === 'event' && post.eventDetails?.title?.trim()) {
    const evTitle = toTitleCasePhrase(post.eventDetails.title.trim());
    const evLower = evTitle.toLowerCase();
    if (cleanWords.length > 0 && cleanWords.length <= 8) {
      const bodyTitle = toTitleCasePhrase(cleanWords.join(' '));
      const bodyLower = bodyTitle.toLowerCase();
      if (!evLower.includes(bodyLower) && !bodyLower.includes(evLower)) {
        const prefix = evTitle.split(/\s+/).length === 1 ? `${evTitle} Event:` : `${evTitle} —`;
        return `${prefix} ${bodyTitle}`.slice(0, 90);
      }
      return bodyTitle.slice(0, 90);
    }
    return (evTitle.split(/\s+/).length === 1 ? `${evTitle} Event` : evTitle).slice(0, 90);
  }

  // 3. Role / company milestone extraction cleanly without canned filler
  const joinedRoleMatch = body.match(/\b(?:joined|starting at|started at|offer from)\s+([A-Z][A-Za-z0-9&.]+(?:\s+[A-Z][A-Za-z0-9&.]+){0,2})\s+as\s+(?:a|an)\s+([A-Za-z\s-]{3,35})(?:[.,!]|$)/);
  if (joinedRoleMatch) {
    return toTitleCasePhrase(`${joinedRoleMatch[2].trim()} Role at ${joinedRoleMatch[1].trim()}`).slice(0, 85);
  }

  // 4. Short descriptive posts (<= 8 words) -> crisp cleaned topic/subject heading
  if (cleanWords.length <= 8) {
    const base = toTitleCasePhrase(cleanWords.join(' '));
    if (post.category === 'event' && !/\b(session|event|workshop|meetup)\b/i.test(base)) {
      return `${base} Event`;
    }
    return base.slice(0, 80);
  }

  // 5. Derive grammatical heading from summary's central clause (never identical canned headings)
  const firstSummarySentence = splitSentences(summary)[0] || '';
  const headline = buildGrammaticalHeadline(firstSummarySentence);
  if (headline.length >= 12 && headline.length <= 85) {
    return headline;
  }

  // Topic-anchored fallback if summary phrases are overly short/long
  const primaryTopic = keyTopics[0] && keyTopics[0] !== 'General Update' ? keyTopics[0] : 'Post Highlights';
  const topicAnchorWords = body
    .split(/\s+/)
    .filter((w) => /^[a-zA-Z]{4,}$/.test(w) && !STOPWORDS.has(w.toLowerCase()))
    .slice(0, 3);
  return topicAnchorWords.length >= 2
    ? `${primaryTopic}: ${toTitleCasePhrase(topicAnchorWords.join(' '))}`
    : primaryTopic;
}

/**
 * Runs the complete 3-model Story Timeline pipeline on a single Post:
 * - BART (`facebook/bart-large-cnn`) for summarization
 * - BART-MNLI (`facebook/bart-large-mnli`) for zero-shot topic classification
 * - RoBERTa (`cardiffnlp/twitter-roberta-base-sentiment-latest`) for sentiment analysis
 */
export async function analyzePostForTimeline(post: PostInput): Promise<AnalyzedPostResult> {
  const { explicitTitle, body } = cleanPostText(post.content || '');
  const apiKey = getHuggingFaceApiKey();

  // Combine body + any explicit context cleanly for semantic classification
  const textWithContext = [
    explicitTitle || '',
    body,
    post.eventDetails?.title ? `Event: ${post.eventDetails.title}` : '',
    post.locationDetails?.placeName ? `Location: ${post.locationDetails.placeName}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .trim();

  // Step 1: BART summarization first so MNLI & heading can leverage distilled summary if lengthy
  const { summary, usedBart } = await summarizeWithBartPipeline(body, post, explicitTitle, apiKey);

  // Step 2: Run BART-MNLI topic classification and RoBERTa sentiment in parallel
  const classificationText = wordCount(body) > 120 ? `${explicitTitle || ''}\n${summary}\n${body.slice(0, 900)}` : textWithContext;
  const [{ keyTopics, usedMnli }, { sentiment, confidence, usedRoberta }] = await Promise.all([
    classifyTopicsWithMnli(classificationText, post, apiKey),
    analyzeSentimentWithRoberta(textWithContext, apiKey),
  ]);

  // Step 3: Post-specific heading & cross-model consistency
  const title = generatePostSpecificHeading(explicitTitle, body, summary, keyTopics, post);

  const modelsSucceeded = [usedBart, usedMnli, usedRoberta].filter(Boolean).length;
  const analysisSource: AnalyzedPostResult['analysisSource'] =
    modelsSucceeded === 3 ? 'huggingface_3model' : modelsSucceeded > 0 ? 'hybrid' : 'local_fallback';

  return {
    title,
    summary,
    sentiment,
    keyTopics,
    confidence,
    analysisSource,
  };
}
