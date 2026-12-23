const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const TAVILY_SEARCH_ENDPOINT = 'https://api.tavily.com/search';
const TAVILY_TIMEOUT_MS = 15000;
const TAVILY_MAX_RESULTS_PER_QUERY = 5;

// Terms indicating genuine hiring, assessment, engineering, or interview relevance
const RECRUITMENT_CONTEXT_RE =
  /\b(interview|interviews|assessment|assessments|coding|oa|online test|hackerrank|leetcode|geeksforgeeks|glassdoor|ambitionbox|recruitment|hiring|careers|engineer|developer|analyst|scientist|role|skills|syllabus|pattern|round|rounds|questions|experience|technical|job|intern|fresher|preparation|prep|rubric|evaluation|system design)\b/i;

// Generic unrelated, promotional press-release, or low-signal domains to discard
const IRRELEVANT_DOMAIN_RE =
  /(pinterest\.|instagram\.com\/p\/|facebook\.com\/login|tiktok\.com|youtube\.com\/results|finance\.yahoo\.com|prnewswire\.com|globenewswire\.com|businesswire\.com|einpresswire\.com|benzinga\.com)/i;

// Recognized corporate domain/brand aliases (strictly for domain/alias matching, NEVER hardcoding interview rules)
const COMPANY_BRAND_ALIASES = {
  meta: ['meta', 'facebook', 'metacareers', 'fb'],
  facebook: ['facebook', 'meta', 'metacareers', 'fb'],
  google: ['google', 'withgoogle', 'alphabet'],
  amazon: ['amazon', 'aws', 'amazon.jobs', 'aboutamazon'],
  microsoft: ['microsoft', 'msft'],
  apple: ['apple'],
  netflix: ['netflix'],
  uber: ['uber'],
  mastercard: ['mastercard'],
  jpmorgan: ['jpmorgan', 'jpmorganchase', 'chase'],
  'jp morgan': ['jpmorgan', 'jpmorganchase', 'jp morgan'],
  goldman: ['goldman', 'goldmansachs', 'goldman sachs'],
  'goldman sachs': ['goldman', 'goldmansachs', 'goldman sachs'],
};

const OTHER_WELL_KNOWN_COMPANIES = [
  'citadel', 'jane street', 'two sigma', 'palantir', 'databricks', 'snowflake',
  'stripe', 'airbnb', 'uber', 'lyft', 'doordash', 'netflix', 'apple', 'amazon',
  'google', 'meta', 'microsoft', 'nvidia', 'openai', 'anthropic', 'oracle',
  'salesforce', 'adobe', 'intuit', 'linkedin', 'bytedance', 'tiktok', 'snap',
  'robinhood', 'coinbase', 'bloomberg', 'goldman sachs', 'jpmorgan', 'morgan stanley',
  'mastercard', 'visa', 'paypal', 'shopify', 'atlassian', 'spotify',
];

const SKILL_SYNONYM_MAP = {
  dsa: ['dsa', 'data structure', 'data structures', 'algorithm', 'algorithms', 'leetcode', 'coding round', 'problem solving'],
  ml: ['ml', 'machine learning', 'scikit', 'model training', 'supervised', 'unsupervised'],
  dl: ['dl', 'deep learning', 'neural network', 'pytorch', 'tensorflow', 'cnn', 'rnn', 'transformer'],
  ai: ['ai', 'artificial intelligence', 'llm', 'generative ai', 'genai', 'machine learning'],
  hr: ['hr', 'human resource', 'human resources', 'talent acquisition', 'recruiter', 'people operations'],
  qa: ['qa', 'quality assurance', 'testing', 'automation testing', 'selenium', 'cypress'],
  sql: ['sql', 'mysql', 'postgresql', 'postgres', 'database', 'queries', 'rdbms', 'pl/sql'],
  mern: ['mern', 'mongodb', 'express', 'react', 'node.js', 'nodejs', 'full stack'],
  mean: ['mean', 'mongodb', 'express', 'angular', 'node.js', 'full stack'],
  nlp: ['nlp', 'natural language processing', 'text mining', 'llm', 'bert'],
  cv: ['computer vision', 'opencv', 'image processing', 'object detection'],
  sde: ['sde', 'software engineer', 'software development engineer', 'software engineering'],
  sre: ['sre', 'site reliability', 'devops', 'reliability engineering'],
  dbms: ['dbms', 'database management', 'sql', 'normalization', 'transactions'],
  oop: ['oop', 'oops', 'object oriented', 'object-oriented'],
  oops: ['oop', 'oops', 'object oriented', 'object-oriented'],
  os: ['operating system', 'operating systems', 'concurrency', 'threading', 'memory management'],
  cn: ['computer networks', 'networking', 'tcp/ip', 'http'],
  aws: ['aws', 'amazon web services', 'cloud', 'ec2', 's3', 'lambda'],
  gcp: ['gcp', 'google cloud', 'bigquery', 'cloud platform'],
  k8s: ['k8s', 'kubernetes', 'container orchestration', 'helm'],
  js: ['javascript', 'js', 'ecmascript', 'node', 'frontend'],
  ts: ['typescript', 'ts', 'javascript'],
  ui: ['ui', 'user interface', 'frontend', 'figma', 'design system'],
  ux: ['ux', 'user experience', 'usability', 'wireframe', 'user research'],
  'ui/ux': ['ui/ux', 'ui', 'ux', 'user interface', 'user experience', 'figma'],
  'web development': ['web development', 'web developer', 'frontend', 'backend', 'full stack', 'react', 'angular', 'vue', 'node', 'html', 'css', 'javascript', 'typescript'],
  'full stack development': ['full stack', 'fullstack', 'frontend', 'backend', 'web developer', 'react', 'node', 'api'],
  'data structures and algorithms': ['dsa', 'data structure', 'data structures', 'algorithm', 'algorithms', 'leetcode', 'coding'],
  'data science': ['data science', 'data scientist', 'python', 'pandas', 'statistics', 'machine learning', 'sql'],
  'data analytics': ['data analyst', 'data analytics', 'sql', 'tableau', 'power bi', 'excel', 'analytics'],
  'cloud computing': ['cloud', 'aws', 'azure', 'gcp', 'devops', 'kubernetes', 'docker'],
  cybersecurity: ['cybersecurity', 'security', 'infosec', 'penetration', 'owasp', 'soc', 'vulnerability'],
  blockchain: ['blockchain', 'web3', 'solidity', 'smart contract', 'ethereum', 'distributed ledger'],
  'blockchain development': ['blockchain', 'web3', 'solidity', 'smart contract', 'ethereum', 'defi'],
};

function expandSkillKeywords(skill) {
  const lower = String(skill || '').toLowerCase().trim();
  if (!lower) return [];

  const tokens = new Set();
  tokens.add(lower);

  if (SKILL_SYNONYM_MAP[lower]) {
    for (const syn of SKILL_SYNONYM_MAP[lower]) {
      tokens.add(syn);
    }
  }

  // Add significant individual words (length >= 3, excluding filler words)
  const stopWords = new Set(['and', 'the', 'for', 'with', 'development', 'developer', 'engineering', 'engineer', 'programming', 'basics']);
  for (const part of lower.split(/[\s/,&-]+/)) {
    const clean = part.trim();
    if (clean.length >= 2 && !stopWords.has(clean)) {
      if (SKILL_SYNONYM_MAP[clean]) {
        for (const syn of SKILL_SYNONYM_MAP[clean]) tokens.add(syn);
      }
      if (clean.length >= 3 || SKILL_SYNONYM_MAP[clean]) {
        tokens.add(clean);
      }
    }
  }

  return Array.from(tokens);
}

function buildJoinedSkillPhrase(skills) {
  const list = Array.isArray(skills) ? skills.filter(Boolean) : [];
  if (list.length === 0) return '';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function normalizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (IRRELEVANT_DOMAIN_RE.test(trimmed)) return null;
    // Strip tracking UTM params & hash for cleaner deduplication
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach((k) =>
      u.searchParams.delete(k)
    );
    u.hash = '';
    return u.toString();
  } catch (_) {
    return null;
  }
}

async function callTavilyBasicSearch({ query, apiKey, maxResults = TAVILY_MAX_RESULTS_PER_QUERY }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TAVILY_TIMEOUT_MS);

  try {
    const res = await fetch(TAVILY_SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: maxResults,
        topic: 'general',
        include_answer: false,
        include_raw_content: false,
      }),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      const apiMsg =
        (typeof data?.detail?.error === 'string' && data.detail.error) ||
        (typeof data?.message === 'string' && data.message) ||
        (typeof data?.error === 'string' && data.error) ||
        `HTTP ${res.status}`;

      const err = new Error(`Tavily Search API error (${res.status}): ${apiMsg}`);
      err.httpStatus = res.status;
      if (res.status === 401 || res.status === 403) {
        err.reason = 'invalid_api_key';
      } else if (res.status === 429 || res.status === 432 || res.status === 433) {
        err.reason = 'quota_exhausted';
      } else {
        err.reason = 'api_error';
      }
      throw err;
    }

    const rawResults = Array.isArray(data?.results) ? data.results : [];
    return rawResults.map((r) => ({
      title: typeof r?.title === 'string' ? r.title.trim() : '',
      url: normalizeHttpUrl(r?.url),
      content: typeof r?.content === 'string' ? r.content.trim() : '',
      score: typeof r?.score === 'number' ? r.score : 0,
    }));
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const tErr = new Error('Tavily Search request timed out.');
      tErr.reason = 'timeout';
      throw tErr;
    }
    if (!err.reason) {
      err.reason = 'network_error';
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Evaluates whether a Tavily result credibly relates to the target company and
 * which selected skills have credible recruitment/technical evidence at that company.
 */
const NEGATIVE_HIRE_RE =
  /\b(no|zero|without|never|not|lacks?|unavailable|unlikely)\s+(?:[a-z]+\s+){0,3}(hiring|role|roles|interview|interviews|assessment|assessments|evidence|connection|opening|openings|jobs?)\b/i;

function escapeRe(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCompanyAliases(companyName) {
  const lower = String(companyName || '').toLowerCase().trim();
  const compact = lower.replace(/[^a-z0-9]/g, '');
  const hyphenated = lower.replace(/\s+/g, '-');
  const firstWord = lower.split(/[\s.,&-]+/).filter((w) => w.length >= 2)[0] || lower;

  const aliases = new Set([lower, compact, hyphenated]);
  if (firstWord && firstWord.length >= 3) aliases.add(firstWord);
  if (COMPANY_BRAND_ALIASES[lower]) {
    for (const a of COMPANY_BRAND_ALIASES[lower]) aliases.add(a);
  }
  return Array.from(aliases).filter((a) => a.length >= 2);
}

function textMatchesAnyAlias(text, aliases) {
  const lower = String(text || '').toLowerCase();
  return aliases.some((alias) => {
    if (alias.includes('.') || alias.includes('-')) {
      return lower.includes(alias);
    }
    return new RegExp(`\\b${escapeRe(alias)}\\b`, 'i').test(lower);
  });
}

function isOfficialCompanyUrl(url, aliases) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathLower = parsed.pathname.toLowerCase();

    for (const alias of aliases) {
      const compact = alias.replace(/[^a-z0-9]/g, '');
      if (!compact || compact.length < 2) continue;
      if (
        host === `${compact}.com` ||
        host === `${compact}careers.com` ||
        host === `${compact}.jobs` ||
        host === `careers.${compact}.com` ||
        host === `jobs.${compact}.com` ||
        host === `about.${compact}.com` ||
        host === `about${compact}.com` ||
        host === `about${compact}.org` ||
        host === `engineering.${compact}.com` ||
        host === `developers.${compact}.com` ||
        host === `techdevguide.with${compact}.com` ||
        host === `learn.${compact}.com` ||
        (host.endsWith(`.${compact}.com`) && /(career|job|hir|about|dev|eng|blog|learn)/i.test(host)) ||
        (host.includes(compact) && /(career|job|how-we-hire|hiring|interview|prep)/i.test(pathLower))
      ) {
        return true;
      }
    }
    return false;
  } catch (_) {
    return false;
  }
}

function classifySourceTier(item, aliases) {
  if (isOfficialCompanyUrl(item.url, aliases)) {
    return 'official_company_guide';
  }
  const lowerUrl = item.url.toLowerCase();
  if (
    /(igotanoffer\.com|interviewing\.io|dataford\.io|prachub\.com|techinterviewhandbook|systemdesign|leetcode\.com|geeksforgeeks\.org|hackerrank\.com|educative\.io)/i.test(
      lowerUrl
    )
  ) {
    return 'technical_interview_guide';
  }
  return 'candidate_experience';
}

function extractUrlCompanyConflict(url, aliases) {
  try {
    const parsed = new URL(url);
    const hostPath = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
    // 1. Structured company directory URL (e.g. prachub.com/companies/citadel/... or dataford.io/interview-guides/citadel/...)
    const structured = parsed.pathname.toLowerCase().match(
      /(?:^|\/)(?:companies|company|interview-guides|employers)\/([a-z0-9-]+)/i
    );
    if (structured && structured[1]) {
      const slug = structured[1].replace(/-/g, ' ');
      if (!textMatchesAnyAlias(slug, aliases) && !textMatchesAnyAlias(structured[1], aliases)) {
        return true;
      }
    }
    // 2. Blogs/slugs naming another well-known company when target aliases are absent from URL
    if (!textMatchesAnyAlias(hostPath, aliases)) {
      for (const other of OTHER_WELL_KNOWN_COMPANIES) {
        if (aliases.includes(other)) continue;
        const otherSlug = other.replace(/\s+/g, '-');
        if (
          parsed.pathname.toLowerCase().includes(otherSlug) ||
          new RegExp(`\\b${escapeRe(other)}\\b`, 'i').test(hostPath)
        ) {
          return true;
        }
      }
    }
    return false;
  } catch (_) {
    return true;
  }
}

function countDistinctCompaniesInTitle(title, aliases) {
  const lowerTitle = String(title || '').toLowerCase();
  let otherCount = 0;
  for (const other of OTHER_WELL_KNOWN_COMPANIES) {
    if (aliases.includes(other)) continue;
    if (new RegExp(`\\b${escapeRe(other)}\\b`, 'i').test(lowerTitle)) {
      otherCount++;
    }
  }
  return otherCount;
}

function evaluateCompanySkillCompatibility(companyName, skills, results) {
  const aliases = getCompanyAliases(companyName);

  const skillKeywordsMap = new Map();
  for (const s of skills) {
    skillKeywordsMap.set(s, expandSkillKeywords(s));
  }

  const relevantResults = [];
  const skillEvidenceCount = new Map(skills.map((s) => [s, 0]));
  const seenUrls = new Set();

  for (const item of results) {
    if (!item.url || !item.title || !item.content) continue;
    if (seenUrls.has(item.url)) continue;

    // Discard low-relevance Tavily hits when score is below credibility floor
    if (typeof item.score === 'number' && item.score > 0 && item.score < 0.3) {
      continue;
    }

    const titleLower = item.title.toLowerCase();
    const contentLower = item.content.toLowerCase();
    const textBlob = `${titleLower} ${item.url.toLowerCase()} ${contentLower}`;

    if (NEGATIVE_HIRE_RE.test(textBlob)) continue;

    // Reject if the URL path clearly belongs to a different company (e.g. Citadel page on Meta query)
    if (extractUrlCompanyConflict(item.url, aliases)) {
      continue;
    }

    const targetInTitle = textMatchesAnyAlias(titleLower, aliases);
    const targetInUrl = textMatchesAnyAlias(item.url.toLowerCase(), aliases);
    const targetInContent = textMatchesAnyAlias(contentLower, aliases);

    if (!targetInTitle && !targetInUrl && !targetInContent) {
      continue;
    }

    const isOfficial = isOfficialCompanyUrl(item.url, aliases);
    const otherCompaniesInTitle = countDistinctCompaniesInTitle(titleLower, aliases);

    // Reject multi-company aggregator roundups or articles whose title explicitly focuses on another company
    if (!isOfficial) {
      if (!targetInTitle && otherCompaniesInTitle >= 1) {
        continue;
      }
      if (otherCompaniesInTitle >= 2 && !targetInUrl) {
        continue;
      }
      // Require target company in title or URL unless content repeatedly centers on it (not sidebar mention)
      if (!targetInTitle && !targetInUrl) {
        const mentionMatches = contentLower.match(
          new RegExp(`\\b(${aliases.map(escapeRe).join('|')})\\b`, 'gi')
        );
        if (!mentionMatches || mentionMatches.length < 2) {
          continue;
        }
      }
    }

    const matchedSkillsForResult = [];
    for (const s of skills) {
      const kws = skillKeywordsMap.get(s) || [];
      const matched = kws.some((kw) => {
        if (kw.length <= 3) {
          return new RegExp(`\\b${escapeRe(kw)}\\b`, 'i').test(textBlob);
        }
        return textBlob.includes(kw);
      });
      if (matched) {
        matchedSkillsForResult.push(s);
      }
    }

    const hasRecruitmentContext = RECRUITMENT_CONTEXT_RE.test(textBlob);
    if (!isOfficial && (matchedSkillsForResult.length === 0 || !hasRecruitmentContext)) {
      continue;
    }
    if (isOfficial && matchedSkillsForResult.length === 0 && !hasRecruitmentContext) {
      continue;
    }

    const sourceTier = classifySourceTier(item, aliases);
    // An official page only establishes company-skill compatibility if the result actually matched
    // at least one selected skill (prevents generic careers tips pages from validating unrelated topics like Quantum Biology).
    const attributedSkills = matchedSkillsForResult;
    if (attributedSkills.length === 0) {
      continue;
    }

    for (const ms of attributedSkills) {
      skillEvidenceCount.set(ms, (skillEvidenceCount.get(ms) || 0) + 1);
    }

    seenUrls.add(item.url);
    relevantResults.push({
      ...item,
      sourceTier,
      isOfficialSource: isOfficial,
      matchedSkills: attributedSkills,
      hasRecruitmentContext,
    });
  }

  // Sort results cleanly: Official company guides first, then technical interview guides, then candidate reports
  const tierRank = {
    official_company_guide: 0,
    technical_interview_guide: 1,
    candidate_experience: 2,
  };
  relevantResults.sort((a, b) => {
    const tDiff = (tierRank[a.sourceTier] ?? 9) - (tierRank[b.sourceTier] ?? 9);
    if (tDiff !== 0) return tDiff;
    return (b.score || 0) - (a.score || 0);
  });

  const supportedSkills = [];
  const unsupportedSkills = [];
  for (const s of skills) {
    if ((skillEvidenceCount.get(s) || 0) >= 1) {
      supportedSkills.push(s);
    } else {
      unsupportedSkills.push(s);
    }
  }

  const hasCredibleConnection =
    supportedSkills.length > 0 && relevantResults.length > 0;

  return {
    hasCredibleConnection,
    supportedSkills,
    unsupportedSkills,
    filteredResults: relevantResults,
    skillEvidenceCounts: Object.fromEntries(skillEvidenceCount),
  };
}

/**
 * Executes EXACTLY TWO Tavily Basic Search API requests for company-specific research:
 * Search 1: Company-specific skill priorities across all selected valid skills
 * Search 2: Company-specific interview and coding assessment experiences
 */
async function performCompanyResearchWithTavily(companyName, validSkills) {
  const apiKey = (process.env.TAVILY_API_KEY || '').trim();
  if (!apiKey) {
    console.warn('[RoadmapFinder][Tavily] TAVILY_API_KEY is missing in backend environment.');
    return {
      ok: false,
      reason: 'missing_api_key',
      tavilyCallsMade: 0,
      hasCredibleConnection: false,
      supportedSkills: [],
      unsupportedSkills: validSkills,
      search1Results: [],
      search2Results: [],
      sources: [],
      notice:
        'Company-specific web search (Tavily) is not configured on the server. A general combined roadmap has been generated instead.',
    };
  }

  const joinedSkills = buildJoinedSkillPhrase(validSkills);

  const search1Query = `${companyName} official interview preparation guide ${joinedSkills} careers topics evaluated recommended avoid`;
  const search2Query = `${companyName} ${joinedSkills} coding assessment interview questions frequently asked topics rounds candidate experience`;

  let search1Raw = [];
  let search2Raw = [];
  let tavilyCallsMade = 0;

  try {
    // Execute the exact two Tavily Basic Search calls
    const [r1, r2] = await Promise.all([
      callTavilyBasicSearch({ query: search1Query, apiKey, maxResults: TAVILY_MAX_RESULTS_PER_QUERY }).then(
        (res) => {
          tavilyCallsMade++;
          return res;
        }
      ),
      callTavilyBasicSearch({ query: search2Query, apiKey, maxResults: TAVILY_MAX_RESULTS_PER_QUERY }).then(
        (res) => {
          tavilyCallsMade++;
          return res;
        }
      ),
    ]);
    search1Raw = r1.map((x) => ({ ...x, searchType: 'skill_priorities' }));
    search2Raw = r2.map((x) => ({ ...x, searchType: 'interview_experiences' }));
  } catch (err) {
    console.warn('[RoadmapFinder][Tavily] Company research failed', {
      companyName,
      skillsCount: validSkills.length,
      reason: err?.reason || 'unknown',
      message: err?.message || 'Tavily request failed',
    });

    const reasonMsgMap = {
      invalid_api_key:
        'Company-specific web research could not authenticate with Tavily. A general combined roadmap has been generated instead.',
      quota_exhausted:
        'Company-specific web research quota is temporarily exhausted on Tavily. A general combined roadmap has been generated instead.',
      timeout:
        'Company-specific web research timed out while querying Tavily. A general combined roadmap has been generated instead.',
      network_error:
        'Company-specific web research could not reach Tavily. A general combined roadmap has been generated instead.',
      api_error:
        'Company-specific web research encountered a Tavily service error. A general combined roadmap has been generated instead.',
    };

    return {
      ok: false,
      reason: err?.reason || 'api_error',
      tavilyCallsMade: 2,
      hasCredibleConnection: false,
      supportedSkills: [],
      unsupportedSkills: validSkills,
      search1Results: [],
      search2Results: [],
      sources: [],
      notice:
        reasonMsgMap[err?.reason] ||
        'Company-specific web research could not be completed. A general combined roadmap has been generated instead.',
    };
  }

  const combinedRaw = [...search1Raw, ...search2Raw];
  const compatibility = evaluateCompanySkillCompatibility(companyName, validSkills, combinedRaw);

  if (!compatibility.hasCredibleConnection) {
    console.info('[RoadmapFinder][Tavily] Insufficient/unmatched company-skill connection, falling back to General', {
      companyName,
      validSkills,
      rawCount: combinedRaw.length,
      filteredCount: compatibility.filteredResults.length,
    });

    return {
      ok: true,
      reason: 'insufficient_company_skill_connection',
      tavilyCallsMade: 2,
      hasCredibleConnection: false,
      supportedSkills: [],
      unsupportedSkills: validSkills,
      search1Results: [],
      search2Results: [],
      sources: [],
      notice:
        "We couldn't establish a reliable connection between your selected company and skills. A general combined roadmap has been generated instead.",
    };
  }

  const filteredSearch1 = compatibility.filteredResults.filter(
    (r) => r.searchType === 'skill_priorities'
  );
  const filteredSearch2 = compatibility.filteredResults.filter(
    (r) => r.searchType === 'interview_experiences'
  );

  const sources = compatibility.filteredResults.map((r) => ({
    title: r.title,
    url: r.url,
    sourceTier: r.sourceTier,
    sourceType:
      r.sourceTier === 'official_company_guide'
        ? 'tavily_official_guide'
        : r.searchType === 'skill_priorities'
          ? 'tavily_skill_priorities'
          : 'tavily_interview_experiences',
    verified: true,
  }));

  console.log('[RoadmapFinder][Tavily] Company research succeeded', {
    companyName,
    validSkills,
    supportedSkills: compatibility.supportedSkills,
    unsupportedSkills: compatibility.unsupportedSkills,
    tavilyCallsMade: 2,
    deduplicatedSources: sources.length,
  });

  return {
    ok: true,
    reason: 'success',
    tavilyCallsMade: 2,
    hasCredibleConnection: true,
    supportedSkills: compatibility.supportedSkills,
    unsupportedSkills: compatibility.unsupportedSkills,
    search1Query,
    search2Query,
    search1Results: filteredSearch1,
    search2Results: filteredSearch2,
    sources,
    notice: null,
  };
}

const ROLE_SYNONYM_MAP = {
  'data engineer': ['data engineer', 'data engineering', 'etl', 'data pipeline', 'pipelines', 'spark', 'hadoop', 'sql', 'warehouse', 'kafka', 'airflow', 'snowflake', 'bigquery', 'databricks'],
  'software developer': ['software developer', 'software engineer', 'swe', 'sde', 'application developer', 'backend', 'frontend', 'full stack', 'system design', 'coding', 'apis'],
  'software engineer': ['software engineer', 'software developer', 'swe', 'sde', 'system design', 'coding', 'distributed systems', 'apis'],
  'frontend developer': ['frontend developer', 'front-end', 'frontend engineer', 'ui engineer', 'react', 'angular', 'vue', 'javascript', 'typescript', 'css', 'html'],
  'backend developer': ['backend developer', 'back-end', 'backend engineer', 'server-side', 'microservices', 'apis', 'database', 'sql', 'distributed systems'],
  'full stack developer': ['full stack', 'fullstack', 'full-stack', 'frontend', 'backend', 'react', 'node', 'apis', 'database'],
  'data scientist': ['data scientist', 'data science', 'machine learning', 'statistics', 'python', 'modeling', 'predictive', 'ml'],
  'data analyst': ['data analyst', 'data analytics', 'business intelligence', 'sql', 'tableau', 'power bi', 'reporting', 'analytics'],
  'machine learning engineer': ['machine learning', 'ml engineer', 'deep learning', 'pytorch', 'tensorflow', 'llm', 'mlops', 'model deployment'],
  'devops engineer': ['devops', 'site reliability', 'sre', 'kubernetes', 'docker', 'ci/cd', 'terraform', 'aws', 'cloud infrastructure'],
  'cloud engineer': ['cloud engineer', 'cloud architecture', 'aws', 'azure', 'gcp', 'terraform', 'kubernetes', 'infrastructure'],
  'product manager': ['product manager', 'product management', 'roadmap', 'stakeholders', 'metrics', 'prd', 'user research'],
  'business analyst': ['business analyst', 'requirements gathering', 'stakeholders', 'sql', 'process improvement', 'analytics'],
  'cybersecurity analyst': ['cybersecurity', 'security analyst', 'infosec', 'soc', 'vulnerability', 'penetration', 'siem', 'owasp'],
  'qa engineer': ['qa engineer', 'quality assurance', 'automation testing', 'selenium', 'cypress', 'test cases', 'sdet'],
};

function expandRoleKeywordsForSearchCheck(targetRole) {
  const lower = String(targetRole || '').toLowerCase().trim().replace(/\s+/g, ' ');
  const domainTokens = new Set();
  if (!lower) return { fullPhrase: '', domainTokens: [], isGenericOnly: true };

  if (ROLE_SYNONYM_MAP[lower]) {
    for (const syn of ROLE_SYNONYM_MAP[lower]) domainTokens.add(syn);
  }

  const genericRoleWords = new Set([
    'engineer', 'developer', 'analyst', 'manager', 'specialist', 'associate', 'consultant',
    'architect', 'lead', 'senior', 'junior', 'intern', 'trainee', 'executive', 'coordinator',
    'officer', 'director', 'staff', 'principal', 'the', 'and', 'for', 'of', 'in',
  ]);

  const parts = lower.split(/[\s/,&-]+/).filter(Boolean);
  for (const part of parts) {
    if (part.length >= 2 && !genericRoleWords.has(part)) {
      domainTokens.add(part);
      if (SKILL_SYNONYM_MAP[part]) {
        for (const s of SKILL_SYNONYM_MAP[part]) domainTokens.add(s);
      }
    }
  }

  // Fallback if every token in role was generic (rare) -> include full normalized phrase
  if (domainTokens.size === 0) {
    domainTokens.add(lower);
  }

  return {
    fullPhrase: lower,
    domainTokens: Array.from(domainTokens),
  };
}

function classifyResumeSourceTier(item, aliases) {
  if (isOfficialCompanyUrl(item.url, aliases)) {
    return 'official_company_career';
  }
  const lowerUrl = item.url.toLowerCase();
  if (/(linkedin\.com\/jobs|indeed\.com|glassdoor\.|levels\.fyi|builtin\.com|wellfound\.com|greenhouse\.io|lever\.co|myworkdayjobs\.com)/i.test(lowerUrl)) {
    return 'job_posting_or_careers';
  }
  if (/(igotanoffer\.com|interviewing\.io|dataford\.io|prachub\.com|techinterviewhandbook|leetcode\.com|geeksforgeeks\.org|hackerrank\.com|educative\.io)/i.test(lowerUrl)) {
    return 'technical_interview_guide';
  }
  return 'secondary_source';
}

/**
 * Executes EXACTLY ONE Tavily Basic Search API request for AI Resume Analyzer
 * to retrieve official company job descriptions, career pages, requirements,
 * engineering practices, and public interview preparation context for (companyName + targetRole).
 */
async function performResumeCompanyRoleResearch(companyName, targetRole) {
  const apiKey = (process.env.TAVILY_API_KEY || '').trim();
  if (!apiKey) {
    console.warn('[ResumeAnalyzer][Tavily] TAVILY_API_KEY is missing in backend environment.');
    return {
      ok: false,
      reason: 'missing_api_key',
      tavilyCallsMade: 0,
      hasCredibleConnection: false,
      sources: [],
      results: [],
      notice:
        'Company-specific web search (Tavily) is not configured on the server. Evaluated using general role expectations instead.',
    };
  }

  const query = `"${companyName}" "${targetRole}" careers job description required skills qualifications interview`;
  let rawResults = [];

  try {
    rawResults = await callTavilyBasicSearch({
      query,
      apiKey,
      maxResults: 8,
    });
  } catch (err) {
    console.warn('[ResumeAnalyzer][Tavily] Company-role research failed', {
      companyName,
      targetRole,
      reason: err?.reason || 'unknown',
      message: err?.message || 'Tavily request failed',
    });

    const noticeMap = {
      invalid_api_key:
        'Company-specific research via Tavily could not authenticate. Proceeding with general role-based resume evaluation.',
      quota_exhausted:
        'Tavily research quota is temporarily reached. Proceeding with general role-based resume evaluation without penalty.',
      timeout:
        'Company-specific web search timed out. Proceeding cleanly with general role-based resume evaluation.',
      network_error:
        'Could not reach Tavily web search right now. Proceeding with general role-based resume evaluation.',
      api_error:
        'Tavily company research returned an error. Proceeding with general role-based resume evaluation.',
    };

    return {
      ok: false,
      reason: err?.reason || 'api_error',
      tavilyCallsMade: 1,
      hasCredibleConnection: false,
      sources: [],
      results: [],
      notice:
        noticeMap[err?.reason] ||
        'Company-specific research could not be completed. Proceeding with general role-based resume evaluation.',
    };
  }

  const aliases = getCompanyAliases(companyName);
  const { fullPhrase, domainTokens } = expandRoleKeywordsForSearchCheck(targetRole);
  const filtered = [];
  const seenUrls = new Set();

  for (const item of rawResults) {
    if (!item.url || !item.title || !item.content) continue;
    if (seenUrls.has(item.url)) continue;
    if (typeof item.score === 'number' && item.score > 0 && item.score < 0.25) continue;

    const titleLower = item.title.toLowerCase();
    const contentLower = item.content.toLowerCase();
    const urlLower = item.url.toLowerCase();
    const textBlob = `${titleLower} ${urlLower} ${contentLower}`;

    if (NEGATIVE_HIRE_RE.test(textBlob)) continue;
    if (extractUrlCompanyConflict(item.url, aliases)) continue;

    const companyInTitle = textMatchesAnyAlias(titleLower, aliases);
    const companyInUrl = textMatchesAnyAlias(urlLower, aliases);
    const companyInContent = textMatchesAnyAlias(contentLower, aliases);
    if (!companyInTitle && !companyInUrl && !companyInContent) continue;

    const isOfficial = isOfficialCompanyUrl(item.url, aliases);
    const otherCompaniesInTitle = countDistinctCompaniesInTitle(titleLower, aliases);
    if (!isOfficial) {
      if (!companyInTitle && otherCompaniesInTitle >= 1) continue;
      if (otherCompaniesInTitle >= 2 && !companyInUrl) continue;
      if (!companyInTitle && !companyInUrl) {
        const mentionMatches = contentLower.match(
          new RegExp(`\\b(${aliases.map(escapeRe).join('|')})\\b`, 'gi')
        );
        if (!mentionMatches || mentionMatches.length < 2) continue;
      }
    }

    const hasRecruitmentContext = RECRUITMENT_CONTEXT_RE.test(textBlob);
    const hasExactRolePhrase = fullPhrase ? textBlob.includes(fullPhrase) : false;
    const matchedRoleTokens = domainTokens.filter((tok) => {
      if (tok.length <= 3) {
        return new RegExp(`\\b${escapeRe(tok)}\\b`, 'i').test(textBlob);
      }
      return textBlob.includes(tok);
    });

    if (!hasRecruitmentContext) continue;
    if (!hasExactRolePhrase && matchedRoleTokens.length === 0) continue;

    const sourceTier = classifyResumeSourceTier(item, aliases);
    seenUrls.add(item.url);
    filtered.push({
      title: item.title,
      url: item.url,
      content: item.content.slice(0, 1800),
      score: item.score,
      sourceTier,
      isOfficialSource: isOfficial,
      matchedRoleTokens,
      hasExactRolePhrase,
    });
  }

  const tierPriority = {
    official_company_career: 0,
    job_posting_or_careers: 1,
    technical_interview_guide: 2,
    secondary_source: 3,
  };
  filtered.sort((a, b) => {
    const tierDiff = (tierPriority[a.sourceTier] ?? 9) - (tierPriority[b.sourceTier] ?? 9);
    if (tierDiff !== 0) return tierDiff;
    if (a.hasExactRolePhrase !== b.hasExactRolePhrase) return a.hasExactRolePhrase ? -1 : 1;
    return (b.score || 0) - (a.score || 0);
  });

  const topResults = filtered.slice(0, 6);
  const hasCredibleConnection =
    topResults.length > 0 &&
    topResults.some((r) => r.hasExactRolePhrase || r.matchedRoleTokens.length >= 1);

  if (!hasCredibleConnection) {
    console.info('[ResumeAnalyzer][Tavily] Insufficient or unrelated company-role evidence, falling back to General role analysis', {
      companyName,
      targetRole,
      rawCount: rawResults.length,
    });
    return {
      ok: true,
      reason: 'insufficient_or_unrelated_company_role',
      tavilyCallsMade: 1,
      hasCredibleConnection: false,
      sources: [],
      results: [],
      notice: `Could not verify relevant ${targetRole} hiring requirements specifically at "${companyName}". Evaluated using general ${targetRole} standards without penalizing for company mismatch.`,
    };
  }

  const sources = topResults.map((r) => ({
    title: r.title,
    url: r.url,
    sourceTier: r.sourceTier,
  }));

  console.log('[ResumeAnalyzer][Tavily] Single-call company-role research succeeded', {
    companyName,
    targetRole,
    tavilyCallsMade: 1,
    filteredCount: topResults.length,
    hasOfficialSource: topResults.some((r) => r.isOfficialSource),
  });

  return {
    ok: true,
    reason: 'success',
    tavilyCallsMade: 1,
    hasCredibleConnection: true,
    query,
    results: topResults,
    sources,
    notice: null,
  };
}

module.exports = {
  TAVILY_SEARCH_ENDPOINT,
  buildJoinedSkillPhrase,
  expandSkillKeywords,
  normalizeHttpUrl,
  callTavilyBasicSearch,
  getCompanyAliases,
  extractUrlCompanyConflict,
  textMatchesAnyAlias,
  countDistinctCompaniesInTitle,
  evaluateCompanySkillCompatibility,
  performCompanyResearchWithTavily,
  performResumeCompanyRoleResearch,
};
