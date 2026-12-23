/**
 * Rule-Based Mentorship Skill Matching & Normalization Service (Zero LLM / External AI APIs).
 *
 * Aligns directly with existing User schema (skills: [{ name, level: 0..100 }],
 * role: 'student' | 'alumni', universityName, profileUrl, isVerified, connections, connectionRequests).
 */

const VALID_EXPERTISE_LEVELS = ['Beginner', 'Intermediate', 'Expert'];

// Maps UI expertise selections onto GradNet's existing 0-100 skill proficiency scale
// (matching app/dashboard/profile/edit/page.tsx slider: Beginner | Intermediate | Expert)
const EXPERTISE_MIN_THRESHOLDS = {
  Beginner: 1,
  Intermediate: 40,
  Expert: 75,
};

const EXPERTISE_BANDS = {
  Beginner: { min: 1, max: 39 },
  Intermediate: { min: 40, max: 74 },
  Expert: { min: 75, max: 100 },
};

function getExpertiseBandFromLevel(level) {
  const num = Number(level);
  if (!Number.isFinite(num) || num <= 0) return 'Beginner';
  if (num >= 75) return 'Expert';
  if (num >= 40) return 'Intermediate';
  return 'Beginner';
}

function getMinThresholdForExpertise(expertise) {
  return EXPERTISE_MIN_THRESHOLDS[expertise] || EXPERTISE_MIN_THRESHOLDS.Beginner;
}

// Canonical technology/skill registry -> array of lowercase aliases & short forms
const CANONICAL_SKILLS_LIST = [
  { canonical: 'React', aliases: ['react', 'reactjs', 'react.js', 'react js', 'react 18', 'react18'] },
  { canonical: 'Angular', aliases: ['angular', 'angularjs', 'angular.js', 'angular js'] },
  { canonical: 'Vue.js', aliases: ['vue', 'vuejs', 'vue.js', 'vue js'] },
  { canonical: 'Next.js', aliases: ['next', 'nextjs', 'next.js', 'next js'] },
  { canonical: 'JavaScript', aliases: ['javascript', 'js', 'ecmascript', 'es6', 'vanilla js', 'vanilla javascript'] },
  { canonical: 'TypeScript', aliases: ['typescript', 'ts'] },
  { canonical: 'HTML', aliases: ['html', 'html5', 'hypertext markup language'] },
  { canonical: 'CSS', aliases: ['css', 'css3', 'cascading style sheets'] },
  { canonical: 'Tailwind CSS', aliases: ['tailwind', 'tailwindcss', 'tailwind css'] },
  { canonical: 'Redux', aliases: ['redux', 'redux toolkit', 'rtk'] },
  { canonical: 'Node.js', aliases: ['node', 'nodejs', 'node.js', 'node js', 'node-js'] },
  { canonical: 'Express.js', aliases: ['express', 'expressjs', 'express.js', 'express js'] },
  { canonical: 'Django', aliases: ['django'] },
  { canonical: 'Flask', aliases: ['flask'] },
  { canonical: 'FastAPI', aliases: ['fastapi', 'fast api'] },
  { canonical: 'Spring Boot', aliases: ['spring boot', 'springboot', 'spring'] },
  { canonical: 'REST API', aliases: ['rest', 'rest api', 'rest apis', 'restful', 'restful api', 'restful apis'] },
  { canonical: 'GraphQL', aliases: ['graphql', 'gql'] },
  { canonical: 'SQL', aliases: ['sql', 'structured query language'] },
  { canonical: 'MySQL', aliases: ['mysql', 'my sql'] },
  { canonical: 'PostgreSQL', aliases: ['postgresql', 'postgres', 'psql'] },
  { canonical: 'MongoDB', aliases: ['mongodb', 'mongo', 'mongo db'] },
  { canonical: 'Redis', aliases: ['redis'] },
  { canonical: 'NoSQL', aliases: ['nosql', 'no sql'] },
  { canonical: 'Database', aliases: ['database', 'databases', 'dbms', 'database management system', 'database management systems', 'rdbms'] },
  { canonical: 'Python', aliases: ['python', 'py', 'python3', 'python 3'] },
  { canonical: 'Java', aliases: ['java', 'core java'] },
  { canonical: 'C++', aliases: ['c++', 'cpp', 'cplusplus'] },
  { canonical: 'C#', aliases: ['c#', 'csharp', 'c sharp'] },
  { canonical: 'C', aliases: ['c', 'c programming', 'c language'] },
  { canonical: 'Go', aliases: ['go', 'golang'] },
  { canonical: 'Rust', aliases: ['rust', 'rustlang'] },
  { canonical: 'PHP', aliases: ['php'] },
  { canonical: 'DSA', aliases: ['dsa', 'data structures and algorithms', 'data structures & algorithms', 'data structures', 'algorithms', 'competitive programming'] },
  { canonical: 'OOP', aliases: ['oop', 'oops', 'object oriented programming', 'object-oriented programming'] },
  { canonical: 'Operating Systems', aliases: ['os', 'operating system', 'operating systems'] },
  { canonical: 'Computer Networks', aliases: ['cn', 'computer networks', 'computer networking', 'networking'] },
  { canonical: 'System Design', aliases: ['system design', 'hld', 'lld', 'distributed systems'] },
  { canonical: 'AWS', aliases: ['aws', 'amazon web services'] },
  { canonical: 'GCP', aliases: ['gcp', 'google cloud', 'google cloud platform'] },
  { canonical: 'Azure', aliases: ['azure', 'microsoft azure'] },
  { canonical: 'Cloud Computing', aliases: ['cloud computing', 'cloud'] },
  { canonical: 'Docker', aliases: ['docker', 'containerization'] },
  { canonical: 'Kubernetes', aliases: ['kubernetes', 'k8s'] },
  { canonical: 'Linux', aliases: ['linux', 'ubuntu', 'unix'] },
  { canonical: 'Machine Learning', aliases: ['ml', 'machine learning'] },
  { canonical: 'Deep Learning', aliases: ['dl', 'deep learning'] },
  { canonical: 'Artificial Intelligence', aliases: ['ai', 'artificial intelligence'] },
  { canonical: 'Natural Language Processing', aliases: ['nlp', 'natural language processing'] },
  { canonical: 'Data Science', aliases: ['data science', 'data analytics', 'analytics'] },
  { canonical: 'PyTorch', aliases: ['pytorch'] },
  { canonical: 'TensorFlow', aliases: ['tensorflow', 'tf'] },
  { canonical: 'Apache Spark', aliases: ['spark', 'apache spark', 'pyspark'] },
  { canonical: 'Git', aliases: ['git', 'github', 'gitlab', 'version control'] },
  { canonical: 'Firebase', aliases: ['firebase'] },
  { canonical: 'Apache', aliases: ['apache', 'apache http server'] },
  { canonical: 'UI/UX Design', aliases: ['ui/ux', 'ui ux', 'ui/ux design', 'figma', 'user experience', 'product design'] },
  { canonical: 'Team Leadership', aliases: ['team leadership', 'leadership', 'engineering leadership'] },
  { canonical: 'Product Management', aliases: ['product management', 'pm', 'product strategy'] },
];

// Established non-interchangeable technology stacks -> canonical component skills
const TECH_STACKS = [
  {
    stackName: 'MERN Stack',
    aliases: ['mern', 'mern stack', 'mern-stack', 'mern developer'],
    components: ['MongoDB', 'Express.js', 'React', 'Node.js'],
  },
  {
    stackName: 'MEAN Stack',
    aliases: ['mean', 'mean stack', 'mean-stack', 'mean developer'],
    components: ['MongoDB', 'Express.js', 'Angular', 'Node.js'],
  },
  {
    stackName: 'MEVN Stack',
    aliases: ['mevn', 'mevn stack', 'mevn-stack'],
    components: ['MongoDB', 'Express.js', 'Vue.js', 'Node.js'],
  },
  {
    stackName: 'PERN Stack',
    aliases: ['pern', 'pern stack', 'pern-stack'],
    components: ['PostgreSQL', 'Express.js', 'React', 'Node.js'],
  },
  {
    stackName: 'FERN Stack',
    aliases: ['fern', 'fern stack', 'fern-stack'],
    components: ['Firebase', 'Express.js', 'React', 'Node.js'],
  },
  {
    stackName: 'LAMP Stack',
    aliases: ['lamp', 'lamp stack', 'lamp-stack'],
    components: ['Linux', 'Apache', 'MySQL', 'PHP'],
  },
];

// Conservative broader/related skill relevance rules:
// When requested skill is KEY, a profile holding `skill` gets weak partial weight (`weight < 1.0`)
// and is reported ONLY as related/broader context, NEVER as confirmed expertise in KEY.
const RELATED_SKILL_RULES = {
  SQL: [
    { canonical: 'Database', weight: 0.35, relation: 'Broader category' },
    { canonical: 'MySQL', weight: 0.70, relation: 'SQL dialect/RDBMS' },
    { canonical: 'PostgreSQL', weight: 0.70, relation: 'SQL dialect/RDBMS' },
  ],
  Database: [
    { canonical: 'SQL', weight: 0.65, relation: 'Relational query skill' },
    { canonical: 'MySQL', weight: 0.65, relation: 'Relational DB engine' },
    { canonical: 'PostgreSQL', weight: 0.65, relation: 'Relational DB engine' },
    { canonical: 'MongoDB', weight: 0.60, relation: 'NoSQL DB engine' },
    { canonical: 'NoSQL', weight: 0.60, relation: 'Database paradigm' },
  ],
  MySQL: [
    { canonical: 'SQL', weight: 0.65, relation: 'Core SQL language' },
    { canonical: 'Database', weight: 0.35, relation: 'Broader category' },
  ],
  PostgreSQL: [
    { canonical: 'SQL', weight: 0.65, relation: 'Core SQL language' },
    { canonical: 'Database', weight: 0.35, relation: 'Broader category' },
  ],
  MongoDB: [
    { canonical: 'NoSQL', weight: 0.55, relation: 'Broader NoSQL paradigm' },
    { canonical: 'Database', weight: 0.30, relation: 'Broader category' },
  ],
  JavaScript: [
    { canonical: 'TypeScript', weight: 0.65, relation: 'Typed JS superset' },
  ],
  TypeScript: [
    { canonical: 'JavaScript', weight: 0.35, relation: 'Underlying language' },
  ],
  React: [
    { canonical: 'Next.js', weight: 0.65, relation: 'React framework' },
  ],
  'Next.js': [
    { canonical: 'React', weight: 0.40, relation: 'Underlying library' },
  ],
  AWS: [
    { canonical: 'Cloud Computing', weight: 0.35, relation: 'Broader category' },
  ],
  GCP: [
    { canonical: 'Cloud Computing', weight: 0.35, relation: 'Broader category' },
  ],
  Azure: [
    { canonical: 'Cloud Computing', weight: 0.35, relation: 'Broader category' },
  ],
  'Cloud Computing': [
    { canonical: 'AWS', weight: 0.65, relation: 'Cloud platform' },
    { canonical: 'GCP', weight: 0.65, relation: 'Cloud platform' },
    { canonical: 'Azure', weight: 0.65, relation: 'Cloud platform' },
  ],
  'Machine Learning': [
    { canonical: 'Deep Learning', weight: 0.60, relation: 'ML specialization' },
    { canonical: 'Data Science', weight: 0.45, relation: 'Related domain' },
  ],
  'Deep Learning': [
    { canonical: 'Machine Learning', weight: 0.45, relation: 'Parent domain' },
  ],
  'Artificial Intelligence': [
    { canonical: 'Machine Learning', weight: 0.55, relation: 'Core AI subfield' },
    { canonical: 'Deep Learning', weight: 0.50, relation: 'AI subfield' },
  ],
  'Data Science': [
    { canonical: 'Machine Learning', weight: 0.50, relation: 'Applied modeling' },
    { canonical: 'Apache Spark', weight: 0.40, relation: 'Big data tooling' },
  ],
  Kubernetes: [
    { canonical: 'Docker', weight: 0.40, relation: 'Container prerequisite' },
  ],
};

// Precomputed lookup indices
const ALIAS_TO_CANONICAL = new Map();
const COMPACT_TO_CANONICAL = new Map();
const STACK_ALIAS_TO_STACK = new Map();
const FUZZY_CORPUS = []; // { key, compactKey, canonical, isStack, stack }

function normalizeSpacing(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function makeCompactKey(str) {
  // Preserve c++, c#, .net distinctions so symbols are never conflated with plain letters
  if (/^c\+\+$/i.test(str.trim())) return 'c++';
  if (/^c#$/i.test(str.trim())) return 'c#';
  return str
    .toLowerCase()
    .replace(/\.js\b/g, 'js')
    .replace(/[\s.\-_&]+/g, '');
}

for (const entry of CANONICAL_SKILLS_LIST) {
  for (const rawAlias of entry.aliases) {
    const key = normalizeSpacing(rawAlias);
    ALIAS_TO_CANONICAL.set(key, entry.canonical);
    const compact = makeCompactKey(key);
    if (compact.length >= 2 && !COMPACT_TO_CANONICAL.has(compact)) {
      COMPACT_TO_CANONICAL.set(compact, entry.canonical);
    }
    if (compact.length >= 4) {
      FUZZY_CORPUS.push({
        key,
        compactKey: compact,
        canonical: entry.canonical,
        isStack: false,
      });
    }
  }
}

for (const stack of TECH_STACKS) {
  for (const rawAlias of stack.aliases) {
    const key = normalizeSpacing(rawAlias);
    STACK_ALIAS_TO_STACK.set(key, stack);
    // Intentionally omit stack aliases from FUZZY_CORPUS so distinct stacks (MERN vs MEAN) are never interchangeable
  }
}

/**
 * Optimal String Alignment (restricted Damerau-Levenshtein) distance so single-character
 * adjacent transpositions like "Recat" <-> "React" have edit distance 1.
 */
function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function titleCaseClean(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Resolves any user-entered or profile-stored skill name into a canonical identifier.
 * Handles casing, punctuation/spacing variants, known aliases/short forms, established stacks,
 * and typo-tolerant fuzzy matching (threshold-guarded to prevent false positives).
 */
function resolveSkill(rawSkill) {
  const displayRaw = titleCaseClean(rawSkill);
  const key = normalizeSpacing(displayRaw);
  if (!key) return null;

  // 1. Exact stack alias lookup (e.g. "MERN Stack", "mern")
  if (STACK_ALIAS_TO_STACK.has(key)) {
    const stack = STACK_ALIAS_TO_STACK.get(key);
    return {
      raw: displayRaw,
      canonical: stack.stackName,
      isStack: true,
      stack,
      matchKind: 'exact_or_alias',
    };
  }

  // 2. Exact skill / alias lookup (e.g. "React", "js", "dsa", "Structured Query Language")
  if (ALIAS_TO_CANONICAL.has(key)) {
    return {
      raw: displayRaw,
      canonical: ALIAS_TO_CANONICAL.get(key),
      isStack: false,
      stack: null,
      matchKind: 'exact_or_alias',
    };
  }

  // 3. Compact punctuation-agnostic lookup (e.g. "Node JS", "Node.js", "NodeJS")
  const compact = makeCompactKey(key);
  for (const stack of TECH_STACKS) {
    if (stack.aliases.some((a) => makeCompactKey(a) === compact)) {
      return {
        raw: displayRaw,
        canonical: stack.stackName,
        isStack: true,
        stack,
        matchKind: 'format_normalized',
      };
    }
  }
  if (COMPACT_TO_CANONICAL.has(compact)) {
    return {
      raw: displayRaw,
      canonical: COMPACT_TO_CANONICAL.get(compact),
      isStack: false,
      stack: null,
      matchKind: 'format_normalized',
    };
  }

  // 4. Controlled fuzzy matching (never run on tokens shorter than 4 chars to prevent short-code collisions)
  if (compact.length >= 4 && !/[+#]/.test(key)) {
    let bestCandidate = null;
    let bestScore = 0;

    for (const candidate of FUZZY_CORPUS) {
      const target = candidate.compactKey;
      const maxLen = Math.max(compact.length, target.length);
      if (Math.abs(compact.length - target.length) > 2) continue;

      const dist = damerauLevenshtein(compact, target);
      const maxAllowedDist = maxLen <= 5 ? 1 : 2;
      if (dist > maxAllowedDist) continue;
      if (dist === 2 && maxLen < 8 && compact[0] !== target[0]) continue;

      const similarity = 1 - dist / maxLen;
      if (similarity >= 0.78 && similarity > bestScore) {
        bestScore = similarity;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate) {
      return {
        raw: displayRaw,
        canonical: bestCandidate.canonical,
        isStack: bestCandidate.isStack,
        stack: bestCandidate.stack || null,
        matchKind: 'fuzzy',
        similarity: Math.round(bestScore * 100) / 100,
      };
    }
  }

  // Fallback for unrecognized domain-specific skills (case/space normalized)
  return {
    raw: displayRaw,
    canonical: displayRaw,
    canonicalLower: key,
    isStack: false,
    stack: null,
    matchKind: 'unmapped',
  };
}

function sameCanonicalSkill(resolvedA, resolvedB) {
  if (!resolvedA || !resolvedB) return false;
  if (resolvedA.canonical === resolvedB.canonical) return true;
  if (resolvedA.canonical.toLowerCase() === resolvedB.canonical.toLowerCase()) return true;
  return false;
}

/**
 * Validates and deduplicates requested mentorship skills & expertise levels.
 */
function normalizeRequestedSkills(rawSkills) {
  if (!Array.isArray(rawSkills) || rawSkills.length === 0) {
    return { valid: false, message: 'Please add at least one skill or technology to search.' };
  }

  const normalized = [];
  const seenCanonicals = new Set();

  for (const item of rawSkills) {
    const rawName = typeof item?.name === 'string' ? item.name.trim() : '';
    const level = typeof item?.level === 'string' ? item.level.trim() : 'Beginner';

    if (!rawName || rawName.length > 80) {
      return { valid: false, message: 'Each skill entry must contain a valid skill or technology name.' };
    }
    if (!VALID_EXPERTISE_LEVELS.includes(level)) {
      return { valid: false, message: `Invalid expertise level "${level}". Use Beginner, Intermediate, or Expert.` };
    }

    const resolved = resolveSkill(rawName);
    if (!resolved) continue;

    const dedupeKey = resolved.canonical.toLowerCase();
    if (seenCanonicals.has(dedupeKey)) {
      return {
        valid: false,
        message: `Duplicate skill "${rawName}" detected (matches "${resolved.canonical}"). Remove duplicates before searching.`,
      };
    }
    seenCanonicals.add(dedupeKey);

    normalized.push({
      inputName: rawName,
      canonical: resolved.canonical,
      requestedLevel: level,
      minThreshold: getMinThresholdForExpertise(level),
      resolved,
    });
  }

  if (normalized.length === 0) {
    return { valid: false, message: 'Please provide at least one valid skill.' };
  }

  return { valid: true, skills: normalized };
}

/**
 * Evaluates a single candidate User document against normalized requested skills.
 */
function evaluateCandidateMatch(candidateUser, requestedSkills) {
  const rawProfileSkills = Array.isArray(candidateUser?.skills) ? candidateUser.skills : [];
  if (rawProfileSkills.length === 0) return null;

  // Resolve all valid numeric skills on the user's profile
  const profileEntries = [];
  for (const ps of rawProfileSkills) {
    if (!ps || typeof ps.name !== 'string' || !ps.name.trim()) continue;
    const resolved = resolveSkill(ps.name);
    if (!resolved) continue;
    const numericLevel = Number.isFinite(Number(ps.level))
      ? Math.max(0, Math.min(100, Math.round(Number(ps.level))))
      : 50;
    profileEntries.push({
      originalName: ps.name.trim(),
      level: numericLevel,
      expertiseBand: getExpertiseBandFromLevel(numericLevel),
      resolved,
    });
  }

  if (profileEntries.length === 0) return null;

  // Determine which stacks on the candidate's profile meet the meaningful-proportion activation rule:
  // A stack activates ONLY if >= 2 requested skills AND >= 50% of the stack's own components
  // appear among the user's requested skills (preventing a 1-skill search like "React" alone from
  // matching a generic "MERN Stack" entry).
  const activeStacks = [];
  for (const entry of profileEntries) {
    if (!entry.resolved.isStack || !entry.resolved.stack) continue;
    const stack = entry.resolved.stack;
    const componentSet = new Set(stack.components.map((c) => c.toLowerCase()));
    const overlappingRequested = requestedSkills.filter((req) =>
      componentSet.has(req.canonical.toLowerCase())
    );

    const minComponentsNeeded = Math.max(2, Math.ceil(stack.components.length * 0.5));
    if (overlappingRequested.length >= minComponentsNeeded) {
      activeStacks.push({
        profileEntry: entry,
        stack,
        componentSet,
      });
    }
  }

  const matchedSkills = [];
  const relatedSkills = [];
  const unmatchedSkills = [];
  let totalWeight = 0;
  let directMatchCount = 0;
  let explicitNonStackCount = 0;

  for (const req of requestedSkills) {
    // 1. Check direct / alias / format-normalized / fuzzy match on profile skills
    let bestDirect = null;
    let bestFuzzyFallback = null;

    for (const pEntry of profileEntries) {
      if (sameCanonicalSkill(pEntry.resolved, req.resolved)) {
        if (!bestDirect || pEntry.level > bestDirect.level) {
          bestDirect = pEntry;
        }
        continue;
      }

      // Dynamic fuzzy check ONLY when at least one side is an unmapped custom skill and neither side is a stack
      const eitherIsStack = Boolean(req.resolved.isStack || pEntry.resolved.isStack);
      const bothKnownDistinct =
        req.resolved.matchKind !== 'unmapped' && pEntry.resolved.matchKind !== 'unmapped';
      const reqCompact = makeCompactKey(normalizeSpacing(req.canonical));
      const pCompact = makeCompactKey(normalizeSpacing(pEntry.resolved.canonical));
      if (
        !eitherIsStack &&
        !bothKnownDistinct &&
        reqCompact.length >= 4 &&
        pCompact.length >= 4 &&
        !/[+#]/.test(req.canonical) &&
        !/[+#]/.test(pEntry.resolved.canonical) &&
        Math.abs(reqCompact.length - pCompact.length) <= 2
      ) {
        const dist = damerauLevenshtein(reqCompact, pCompact);
        const maxLen = Math.max(reqCompact.length, pCompact.length);
        const sim = 1 - dist / maxLen;
        if (dist <= (maxLen <= 5 ? 1 : 2) && sim >= 0.78 && !(dist === 2 && maxLen < 8 && reqCompact[0] !== pCompact[0])) {
          if (!bestFuzzyFallback || pEntry.level > bestFuzzyFallback.level) {
            bestFuzzyFallback = { ...pEntry, fuzzyMatchedCustom: true };
          }
        }
      }
    }

    const directCandidate = bestDirect || bestFuzzyFallback;
    if (directCandidate && directCandidate.level >= req.minThreshold) {
      totalWeight += 1.0;
      directMatchCount++;
      explicitNonStackCount++;
      matchedSkills.push({
        requestedSkill: req.inputName,
        canonicalSkill: req.canonical,
        matchedProfileSkill: directCandidate.originalName,
        requestedLevel: req.requestedLevel,
        proficiency: directCandidate.level,
        expertiseBand: directCandidate.expertiseBand,
        matchType: directCandidate.fuzzyMatchedCustom
          ? 'fuzzy'
          : directCandidate.resolved.matchKind === 'fuzzy'
          ? 'fuzzy'
          : 'direct',
        viaStack: null,
      });
      continue;
    }

    // 2. Check activated established technology stack decomposition
    let bestStackMatch = null;
    for (const activeStack of activeStacks) {
      if (
        activeStack.componentSet.has(req.canonical.toLowerCase()) &&
        activeStack.profileEntry.level >= req.minThreshold
      ) {
        if (!bestStackMatch || activeStack.profileEntry.level > bestStackMatch.level) {
          bestStackMatch = activeStack.profileEntry;
        }
      }
    }

    if (bestStackMatch) {
      totalWeight += 1.0;
      directMatchCount++;
      matchedSkills.push({
        requestedSkill: req.inputName,
        canonicalSkill: req.canonical,
        matchedProfileSkill: bestStackMatch.originalName,
        requestedLevel: req.requestedLevel,
        proficiency: bestStackMatch.level,
        expertiseBand: bestStackMatch.expertiseBand,
        matchType: 'stack',
        viaStack: bestStackMatch.resolved.stack.stackName,
      });
      continue;
    }

    // 3. Check conservative broader / related skill rules (never presented as confirmed match)
    const rulesForReq = RELATED_SKILL_RULES[req.canonical] || [];
    let bestRelated = null;
    for (const rule of rulesForReq) {
      for (const pEntry of profileEntries) {
        if (
          pEntry.resolved.canonical.toLowerCase() === rule.canonical.toLowerCase() &&
          pEntry.level >= req.minThreshold
        ) {
          const weighted = rule.weight;
          if (!bestRelated || weighted > bestRelated.weight || (weighted === bestRelated.weight && pEntry.level > bestRelated.proficiency)) {
            bestRelated = {
              requestedSkill: req.inputName,
              canonicalRequested: req.canonical,
              profileSkill: pEntry.originalName,
              canonicalProfileSkill: pEntry.resolved.canonical,
              proficiency: pEntry.level,
              expertiseBand: pEntry.expertiseBand,
              relation: rule.relation,
              weight: weighted,
            };
          }
        }
      }
    }

    if (bestRelated) {
      totalWeight += bestRelated.weight;
      relatedSkills.push(bestRelated);
      continue;
    }

    unmatchedSkills.push(req.inputName);
  }

  const matchPercentage = Math.round((totalWeight / requestedSkills.length) * 100);
  if (matchPercentage < 50 || directMatchCount === 0) {
    return null;
  }

  const maxMatchedProficiency = matchedSkills.reduce((m, s) => Math.max(m, s.proficiency), 0);
  const avgMatchedProficiency =
    matchedSkills.length > 0
      ? Math.round((matchedSkills.reduce((sum, s) => sum + s.proficiency, 0) / matchedSkills.length) * 10) / 10
      : 0;

  return {
    matchPercentage,
    matchedCount: directMatchCount,
    explicitNonStackCount,
    maxMatchedProficiency,
    avgMatchedProficiency,
    highestExpertiseBand: getExpertiseBandFromLevel(maxMatchedProficiency),
    matchedSkills,
    relatedSkills,
    unmatchedSkills,
  };
}

function computeConnectionStatus(currentUser, targetUser) {
  const currentId = String(currentUser._id);
  const targetId = String(targetUser._id);

  const isConnected =
    (Array.isArray(currentUser.connections) &&
      currentUser.connections.some((id) => String(id) === targetId)) ||
    (Array.isArray(targetUser.connections) &&
      targetUser.connections.some((id) => String(id) === currentId));

  if (isConnected) return 'connected';

  const outgoingPending =
    Array.isArray(targetUser.connectionRequests) &&
    targetUser.connectionRequests.some(
      (req) => String(req.from) === currentId && req.status === 'pending'
    );
  if (outgoingPending) return 'pending_sent';

  const incomingPendingReq =
    Array.isArray(currentUser.connectionRequests) &&
    currentUser.connectionRequests.find(
      (req) => String(req.from) === targetId && req.status === 'pending'
    );
  if (incomingPendingReq) return 'pending_received';

  return 'none';
}

/**
 * Computes mentorship matches across eligible DB profiles, applies ranking and optional filters.
 */
function rankAndFilterMentors({
  currentUser,
  candidateUsers,
  requestedSkills,
  sortBy = 'highest_match',
  roleFilter = 'all',
  expertiseFilter = 'all',
}) {
  const currentId = String(currentUser._id);
  const allEligibleMatches = [];

  for (const user of candidateUsers) {
    if (!user || String(user._id) === currentId) continue;
    // Enforce GradNet account eligibility: students or verified alumni only
    if (user.role !== 'student' && !(user.role === 'alumni' && user.isVerified === true)) {
      continue;
    }

    // Role-based institution access rule:
    // - Students can see all students and verified alumni across any institution.
    // - Alumni can see all students across any institution, but only alumni from their same institution.
    if (currentUser.role === 'alumni' && user.role === 'alumni') {
      const currentUni = String(currentUser.universityName || '').trim().toLowerCase();
      const candidateUni = String(user.universityName || '').trim().toLowerCase();
      if (!currentUni || !candidateUni || currentUni !== candidateUni) {
        continue;
      }
    }

    const evaluation = evaluateCandidateMatch(user, requestedSkills);
    if (!evaluation) continue;

    const connectionStatus = computeConnectionStatus(currentUser, user);
    const incomingReq =
      connectionStatus === 'pending_received' && Array.isArray(currentUser.connectionRequests)
        ? currentUser.connectionRequests.find(
            (r) => String(r.from) === String(user._id) && r.status === 'pending'
          )
        : null;

    allEligibleMatches.push({
      _id: String(user._id),
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      fullName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'GradNet Member',
      role: user.role,
      roleLabel: user.role === 'alumni' ? 'Alumni' : 'Student',
      universityName: user.universityName || 'Institution Not Specified',
      graduationYear: user.graduationYear || null,
      currentPosition: user.currentPosition || null,
      currentCompany: user.currentCompany || null,
      profileUrl: user.profileUrl || '',
      isVerified: Boolean(user.isVerified),
      connectionStatus,
      incomingRequestId: incomingReq ? String(incomingReq._id) : null,
      ...evaluation,
    });
  }

  // Apply non-intrusive post-match filters without interfering with underlying matching rules
  let filtered = allEligibleMatches;
  if (roleFilter === 'student' || roleFilter === 'alumni') {
    filtered = filtered.filter((m) => m.role === roleFilter);
  }
  if (VALID_EXPERTISE_LEVELS.includes(expertiseFilter)) {
    const band = EXPERTISE_BANDS[expertiseFilter];
    filtered = filtered.filter((m) =>
      m.matchedSkills.some((s) => s.proficiency >= band.min && s.proficiency <= band.max)
    );
  }

  // Sort results cleanly
  filtered.sort((a, b) => {
    if (sortBy === 'highest_expertise') {
      if (b.maxMatchedProficiency !== a.maxMatchedProficiency) {
        return b.maxMatchedProficiency - a.maxMatchedProficiency;
      }
      if (b.avgMatchedProficiency !== a.avgMatchedProficiency) {
        return b.avgMatchedProficiency - a.avgMatchedProficiency;
      }
      return b.matchPercentage - a.matchPercentage;
    }

    // Default: descending match percentage -> matched skill count -> average proficiency -> explicit skills
    if (b.matchPercentage !== a.matchPercentage) return b.matchPercentage - a.matchPercentage;
    if (b.matchedCount !== a.matchedCount) return b.matchedCount - a.matchedCount;
    if (b.avgMatchedProficiency !== a.avgMatchedProficiency) {
      return b.avgMatchedProficiency - a.avgMatchedProficiency;
    }
    return b.explicitNonStackCount - a.explicitNonStackCount;
  });

  return {
    matches: filtered,
    totalUnfilteredMatches: allEligibleMatches.length,
  };
}

module.exports = {
  VALID_EXPERTISE_LEVELS,
  EXPERTISE_MIN_THRESHOLDS,
  EXPERTISE_BANDS,
  getExpertiseBandFromLevel,
  getMinThresholdForExpertise,
  resolveSkill,
  normalizeRequestedSkills,
  evaluateCandidateMatch,
  computeConnectionStatus,
  rankAndFilterMentors,
  _internal: {
    damerauLevenshtein,
    CANONICAL_SKILLS_LIST,
    TECH_STACKS,
    RELATED_SKILL_RULES,
  },
};
