const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');

let pdfParse = null;
try { pdfParse = require('pdf-parse'); } catch (e) { console.warn('pdf-parse not available; PDF text fallback disabled'); }
let tesseract = null;
try { tesseract = require('tesseract.js'); } catch (e) { console.warn('tesseract.js not available; OCR fallback disabled'); }

// simple utility to strip tags and collapse whitespace
function stripTags(html) {
  return html.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--([\s\S]*?)-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchAndExtract(link, instituteHint) {
  try {
    const res = await fetch(link, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AlumniScraper/1.0)' } });
    if (!res.ok) return null;
    const html = await res.text();

    // Try meta tags first
    const metaTitleMatch = html.match(/<meta\s+property=(?:"|')og:title(?:"|')\s+content=(?:"|')([^"']+)(?:"|')/i)
      || html.match(/<meta\s+name=(?:"|')title(?:"|')\s+content=(?:"|')([^"']+)(?:"|')/i);
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i) || html.match(/<h2[^>]*>([^<]+)<\/h2>/i);

    const nameCandidates = [];
    if (metaTitleMatch) nameCandidates.push(metaTitleMatch[1].trim());
    if (titleMatch) nameCandidates.push(titleMatch[1].trim());
    if (h1Match) nameCandidates.push(h1Match[1].trim());

    // Fallback: look for patterns like "Name: John Doe" or lines with two words capitalized
    const text = stripTags(html);
    const personMatch = text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3})\b/);
    if (personMatch) nameCandidates.push(personMatch[1]);

    const name = nameCandidates.length ? nameCandidates[0] : '';

    // Institute: prefer instituteHint, else try to find explicit institute mention
    let institute = '';
    if (instituteHint && String(text).toLowerCase().includes(String(instituteHint).toLowerCase())) institute = instituteHint;
    else {
      const instMatch = text.match(/(IIT\s+[A-Za-z]+|VIT\s+[A-Za-z]+|College of Engineering Pune|COEP|University of [A-Za-z]+)/i);
      if (instMatch) institute = instMatch[0];
    }

    // Percentage: find patterns like 85% or 85.5% or '85 percent' or 'CGPA 8.5'
    let percentage = '';
    const percMatch = text.match(/(\d{1,3}(?:\.\d+)?)(?:\s?%|\s?(?:percent|percentage|% marks))/i);
    if (percMatch) percentage = percMatch[1] + '%';
    else {
      const cgpaMatch = text.match(/CGPA[:\s]+(\d(?:\.\d+)?)/i);
      if (cgpaMatch) {
        const cg = parseFloat(cgpaMatch[1]);
        if (!isNaN(cg)) percentage = Math.round(cg * 9.5 * 100) / 100 + '%';
      }
    }

    // Department: look for labeled department/branch/major or known department phrases
    let department = '';
    const deptMatch = text.match(/(?:department|dept\.?|branch|stream|major|discipline)(?:\s+of)?[:\- \t]*([A-Za-z0-9 \t\.\&\-\/]{2,80})/i)
      || text.match(/\b(computer\s+(?:science(?:\s+and\s+engineering)?|engineering)|information\s+technology|mechanical\s+engineering|electrical\s+engineering|electronics(?:\s+and\s+(?:telecommunication|communication))?|civil\s+engineering|artificial\s+intelligence(?:\s+and\s+(?:data\s+science|machine\s+learning))?|data\s+science|chemical\s+engineering|biotechnology)\b/i);
    if (deptMatch) department = deptMatch[1].trim();

    // Graduation year: look for labeled year or 4-digit batch/passing year
    let graduationYear = '';
    const gradYearMatch = text.match(/(?:graduation\s*year|passing\s*year|year\s*of\s*(?:passing|graduation)|batch|class\s*of)[:\- \t]*((?:19|20)\d{2})/i)
      || text.match(/\b((?:19|20)\d{2})\b/);
    if (gradYearMatch) graduationYear = gradYearMatch[1].trim();

    return { name, institute, percentage, department, graduationYear };
  } catch (err) {
    console.error('[fetchAndExtract] failed for', link, err && err.message ? err.message : err);
    return null;
  }
}

/**
 * scrapeAlumni
 * - Attempts to discover public alumni entries for a given institute and passing year.
 * - If GOOGLE_CSE_API_KEY and GOOGLE_CSE_CX are provided, it will query Google Custom Search
 *   and return lightweight structured results (title/snippet/link). Parsing names reliably
 *   from arbitrary pages is non-trivial; this service returns candidate results to review.
 * - If no API key is configured, the function returns mock demo data so the admin UI can
 *   be tested locally.
 *
 * NOTE: Scraping third-party sites (LinkedIn, social platforms) may violate their Terms of Service.
 * Always review legal/ToS requirements and prefer official APIs or licensed data providers.
 */
async function scrapeAlumni(institute, passingYear, maxResults = 50, parsePages = true) {
  if (!institute) throw new Error('Missing institute');
  passingYear = Number(passingYear) || new Date().getFullYear();

  const apiKey = process.env.GOOGLE_CSE_API_KEY;
  const cx = process.env.GOOGLE_CSE_CX;

  // If Google Custom Search API is configured, use it to find public pages mentioning alumni
  if (apiKey && cx) {
    const query = `${institute} alumni ${passingYear}`;
    const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(apiKey)}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}&num=${Math.min(maxResults,10)}`;
    console.log('[scrapeService] Google CSE URL:', url);
    let resp;
    try {
      resp = await fetch(url);
    } catch (netErr) {
      console.error('[scrapeService] network error when calling Google CSE', netErr);
      throw new Error('Network error calling Google Custom Search API: ' + (netErr.message || String(netErr)));
    }
    if (!resp.ok) {
      const txt = await resp.text();
      console.error('[scrapeService] Google CSE returned non-OK', resp.status, txt);
      throw new Error(`Google CSE failed: ${resp.status} ${txt}`);
    }
    const json = await resp.json();
    console.log('[scrapeService] Google CSE returned items:', Array.isArray(json.items) ? json.items.length : 0);
    if (Array.isArray(json.items) && json.items.length > 0) {
      const first = json.items[0];
      console.log('[scrapeService] first item preview:', { title: first.title, link: first.link, snippet: first.snippet });
    }
    const items = (json.items || []).map((it, idx) => ({
      source: it.displayLink || it.link,
      title: it.title,
      snippet: it.snippet,
      link: it.link,
      inferredInstitute: institute,
      inferredPassingYear: passingYear,
      // percentage/name are best-effort – consumer of this API should parse pages or ask for manual review
      nameGuess: it.title ? it.title.split('-')[0].trim() : undefined,
      id: `gcs-${idx}-${Date.now()}`,
    }));
    if (parsePages && items.length > 0) {
      const enhanced = [];
      // limit number of pages to fetch to avoid long waits
      const toFetch = items.slice(0, Math.min(items.length, 10));
      for (const it of toFetch) {
        try {
          const parsed = await fetchAndExtract(it.link, institute);
          if (parsed) enhanced.push({ ...it, ...parsed });
          else enhanced.push(it);
        } catch (err) {
          enhanced.push(it);
        }
      }
      // append any remaining items without page parsing
      if (items.length > enhanced.length) enhanced.push(...items.slice(enhanced.length));
      return enhanced;
    }
    return items;
  }

  // Fallback: return mock data for local testing/demo
  const demos = [];
  const count = Math.min(30, maxResults || 30);
  for (let i = 0; i < count; i++) {
    const year = passingYear - Math.floor(Math.random() * 6); // passingYear and below
    demos.push({
      id: `mock-${i}-${Date.now()}`,
      name: `${institute.split(' ')[0] || 'Alum'} Person ${i + 1}`,
      institute,
      passingYear: year,
      percentage: (Math.random() * 30 + 60).toFixed(2),
      source: 'mock-data',
      note: 'This is simulated demo data — configure GOOGLE_CSE_API_KEY and GOOGLE_CSE_CX for real search results or implement an approved scraping pipeline.',
    });
  }
  return demos;
}

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.tif', '.tiff', '.bmp', '.webp', '.gif']);

function countFilledFields(fields) {
  if (!fields) return 0;
  return ['name', 'institute', 'percentage', 'department', 'graduationYear']
    .reduce((count, key) => count + (fields[key] ? 1 : 0), 0);
}

function cleanExtractedValue(value) {
  if (!value) return '';
  return String(value)
    .replace(/^[\s:|\│¦\[\]\-–—]+|[\s:|\│¦\[\]\-–—]+$/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function resolveTesseractOptions() {
  const localCacheDirs = [
    path.resolve(__dirname, '..'),
    path.resolve(__dirname, '..', '..'),
    process.cwd(),
  ];
  for (const dir of localCacheDirs) {
    if (fs.existsSync(path.join(dir, 'eng.traineddata'))) {
      return { cachePath: dir };
    }
  }
  return {};
}

/**
 * Extract raw text from an uploaded PDF or image document using pdf-parse or Tesseract OCR.
 */
async function extractTextFromDocument(filePath, originalName, fileBuffer = null, allowOcrWithoutEnv = false) {
  let extractedText = '';
  try {
    const ext = (path.extname(originalName || '') || path.extname(filePath || '')).toLowerCase();
    if (ext === '.pdf' && pdfParse) {
      try {
        const buf = fileBuffer || fs.readFileSync(filePath);
        const data = await pdfParse(new Uint8Array(buf));
        extractedText = (data && data.text) ? data.text : '';
      } catch (pdfErr) {
        console.warn('pdf-parse failed during document extraction', pdfErr);
      }
    }

    const ocrEnabled = allowOcrWithoutEnv || String(process.env.ENABLE_OCR || '').trim().toLowerCase() === 'true';
    const isImageFile = !ext || IMAGE_EXTENSIONS.has(ext);
    const ocrInput = (filePath && fs.existsSync(filePath)) ? filePath : fileBuffer;

    if ((!extractedText || extractedText.trim().length === 0) && ocrEnabled && tesseract && isImageFile && ocrInput) {
      let worker = null;
      try {
        const { createWorker, PSM } = tesseract;
        const oem = tesseract.OEM ? tesseract.OEM.LSTM_ONLY : 1;
        worker = await createWorker('eng', oem, resolveTesseractOptions());

        // tesseract.js v6 defaults to PSM.SINGLE_BLOCK (6), which frequently drops bordered table rows.
        // Try PSM.AUTO (3) first, then fall back to SINGLE_COLUMN (4) / SPARSE_TEXT (11) if fields are missing.
        const psmCandidates = [
          (PSM && PSM.AUTO) || '3',
          (PSM && PSM.SINGLE_COLUMN) || '4',
          (PSM && PSM.SPARSE_TEXT) || '11',
        ];

        let bestText = '';
        let bestFieldCount = -1;

        for (const psm of psmCandidates) {
          await worker.setParameters({ tessedit_pageseg_mode: psm });
          const { data: { text } } = await worker.recognize(ocrInput);
          const candidateText = text || '';
          const candidateFields = extractFieldsFromText(candidateText);
          const candidateCount = countFilledFields(candidateFields);

          if (candidateCount > bestFieldCount || (!bestText.trim() && candidateText.trim())) {
            bestText = candidateText;
            bestFieldCount = candidateCount;
          }

          if (bestFieldCount === 5) {
            break;
          }
        }

        if (bestText) {
          extractedText = (extractedText || '') + '\n' + bestText;
        }
      } catch (ocrErr) {
        console.warn('OCR failed during document extraction', ocrErr);
      } finally {
        if (worker) {
          try { await worker.terminate(); } catch (_) {}
        }
      }
    }
  } catch (e) {
    console.warn('extractTextFromDocument error', e);
  }
  return extractedText;
}

/**
 * Extract name, institute, percentage, department, and graduationYear from document text.
 */
function extractFieldsFromText(extractedText) {
  let name = '';
  let institute = '';
  let percentage = '';
  let department = '';
  let graduationYear = '';

  if (!extractedText) {
    return { name, institute, percentage, department, graduationYear };
  }

  const lines = extractedText
    .split(/\r?\n/)
    .map(l => l.replace(/^[\s|│¦\[\]]+|[\s|│¦\[\]]+$/g, '').trim())
    .filter(Boolean);

  const anyLabelStartRe = /^(?:(?:student|candidate|full|alumni)\s+)?name\b|^(?:college|institute|institution|university)(?:\s+name)?\b|^(?:percentage|percent|marks|score|aggregate|%)\b|^(?:department|dept\.?|branch|stream|major|discipline|course|program)(?:\s+of)?\b|^(?:graduation\s*year|passing\s*year|year\s*of\s*(?:passing|graduation)|batch|graduated\s*in|passed\s*in|class\s*of|convocation)\b/i;

  // Pass 1: Line-by-line labeled extraction (supports "Label Value", "Label: Value", "Label | Value", "LabelValue", and "Label\nValue")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (!name && !/^(?:institute|college|university|school|father|mother|guardian)\b/i.test(line)) {
      const lm = line.match(/^(?:(?:student|candidate|full|alumni)\s+)?name[:\-–—|│¦ \t]*(.*)$/i);
      if (lm) {
        let val = cleanExtractedValue(lm[1]);
        if (!val && i + 1 < lines.length && !anyLabelStartRe.test(lines[i + 1])) {
          val = cleanExtractedValue(lines[++i]);
        }
        if (val && /^[A-Za-z][A-Za-z \t\.\,\-\&]*$/.test(val)) {
          name = val;
          continue;
        }
      }
    }

    if (!institute) {
      const lm = line.match(/^(?:college|institute|institution|university)(?:\s+name)?[:\-–—|│¦ \t]*(.*)$/i);
      if (lm) {
        let val = cleanExtractedValue(lm[1]);
        if (!val && i + 1 < lines.length && !anyLabelStartRe.test(lines[i + 1])) {
          val = cleanExtractedValue(lines[++i]);
        }
        if (val) {
          institute = val;
          continue;
        }
      }
    }

    if (!percentage) {
      const lm = line.match(/^(?:percentage|percent|marks|score|aggregate|%)[:\-–—|│¦ \t]*(.*)$/i);
      if (lm) {
        let rawVal = cleanExtractedValue(lm[1]);
        if (!rawVal && i + 1 < lines.length && !anyLabelStartRe.test(lines[i + 1])) {
          rawVal = cleanExtractedValue(lines[++i]);
        }
        const numMatch = rawVal.match(/([0-9]{1,3}(?:\.[0-9]+)?)/);
        if (numMatch) {
          percentage = numMatch[1].trim();
          continue;
        }
      }
    }

    if (!department) {
      const lm = line.match(/^(?:department|dept\.?|branch|stream|major|discipline|course|program)(?:\s+of)?[:\-–—|│¦ \t]*(.*)$/i);
      if (lm) {
        let val = cleanExtractedValue(lm[1]);
        if (!val && i + 1 < lines.length && !anyLabelStartRe.test(lines[i + 1])) {
          val = cleanExtractedValue(lines[++i]);
        }
        if (val) {
          department = val;
          continue;
        }
      }
    }

    if (!graduationYear) {
      const lm = line.match(/^(?:graduation\s*year|passing\s*year|year\s*of\s*(?:passing|graduation)|batch|graduated\s*in|passed\s*in|class\s*of|convocation)[:\-–—|│¦ \t]*(.*)$/i);
      if (lm) {
        let rawVal = cleanExtractedValue(lm[1]);
        if (!rawVal && i + 1 < lines.length && !anyLabelStartRe.test(lines[i + 1])) {
          rawVal = cleanExtractedValue(lines[++i]);
        }
        const ym = rawVal.match(/\b((?:19|20)\d{2})\b/);
        if (ym) {
          graduationYear = ym[1].trim();
          continue;
        }
      }
    }
  }

  // Pass 2: Inline labeled regexes (in case multiple labels appear on a single line)
  if (!name) {
    const m1 = extractedText.match(/(?<!institute\s)(?<!college\s)(?<!university\s)(?<!father'?s?\s)(?<!mother'?s?\s)\b(?:(?:student|candidate|full|alumni)\s+)?name[:\-–—|│¦ \t]*([A-Za-z][A-Za-z \t\.\,\-\&]*)/i);
    if (m1) name = cleanExtractedValue(m1[1]);
  }
  if (!institute) {
    const m2 = extractedText.match(/\b(?:college|institute|institution|university)(?:\s+name)?[:\-–—|│¦ \t]*([A-Za-z0-9][A-Za-z0-9 \t\.\&\-\,]*)/i);
    if (m2) institute = cleanExtractedValue(m2[1]);
  }
  if (!percentage) {
    const m3 = extractedText.match(/\b(?:percentage|percent|marks|score|aggregate)[:\-–—|│¦ \t]*([0-9]{1,3}(?:\.[0-9]+)?)/i);
    if (m3) percentage = m3[1].trim();
  }
  if (!department) {
    const m4 = extractedText.match(/\b(?:department|dept\.?|branch|stream|major|discipline)(?:\s+of)?[:\-–—|│¦ \t]*([A-Za-z0-9][A-Za-z0-9 \t\.\&\-\/]*)/i);
    if (m4) department = cleanExtractedValue(m4[1]);
  }
  if (!graduationYear) {
    const m5 = extractedText.match(/\b(?:graduation\s*year|passing\s*year|year\s*of\s*(?:passing|graduation)|batch|graduated\s*in|passed\s*in|class\s*of)[:\-–—|│¦ \t]*((?:19|20)\d{2})/i);
    if (m5) graduationYear = m5[1].trim();
  }

  // Pass 3: Unlabeled heuristic fallback for any remaining missing fields
  if (!name || !institute || !percentage || !department || !graduationYear) {
    const headingRe = /\b(marksheet|marklist|mark\s*sheet|student\s*marksheet|result|certificate|transcript|grade\s*card|statement\s*of\s*marks)\b/i;

    for (const line of lines) {
      if (!percentage) {
        const p = line.match(/([0-9]{1,3}(?:\.[0-9]+)?)\s*%/);
        if (p && parseFloat(p[1]) <= 100) { percentage = p[1].trim(); continue; }
        const p2 = line.match(/(?:percentage|percent)[:\-–—|│¦ \t]*([0-9]{1,3}(?:\.[0-9]+)?)/i);
        if (p2) { percentage = p2[1].trim(); continue; }
        const cgpa = line.match(/\bCGPA[:\-–—|│¦ \t]*(\d(?:\.\d+)?)/i);
        if (cgpa) {
          const cg = parseFloat(cgpa[1]);
          if (!isNaN(cg) && cg <= 10) { percentage = String(Math.round(cg * 9.5 * 100) / 100); continue; }
        }
      }
      if (!department) {
        const knownDept = line.match(/\b(computer\s+(?:science(?:\s+and\s+engineering)?|engineering)|information\s+technology|mechanical\s+engineering|electrical\s+engineering|electronics(?:\s+and\s+(?:telecommunication|communication))?|civil\s+engineering|artificial\s+intelligence(?:\s+and\s+(?:data\s+science|machine\s+learning))?|data\s+science|chemical\s+engineering|biotechnology)\b/i);
        if (knownDept) { department = cleanExtractedValue(knownDept[1]); continue; }
      }
      if (!graduationYear) {
        if (/(graduation|passing|year|batch|convocation|session)/i.test(line)) {
          const ym = line.match(/\b((?:19|20)\d{2})\b/);
          if (ym) { graduationYear = ym[1].trim(); continue; }
        }
      }
      if (!institute) {
        if (!headingRe.test(line) && /(college|institute|university|school|\bIIT\b|\bIIM\b|\bNIT\b|\bBITS\b|\bIIIT\b|\bAIIMS\b|\bIISc\b)/i.test(line)) {
          const inst = cleanExtractedValue(line.replace(/^(?:college|institute|university|school)(?:\s+name)?[:\-–—|│¦ \t]*/i, ''));
          if (inst.length > 2 && inst.length < 200) { institute = inst; continue; }
        }
      }
      if (!name) {
        if (headingRe.test(line) || anyLabelStartRe.test(line)) continue;
        const nameCand = line.replace(/[^A-Za-z\s\.\,\-\&]/g, '').trim();
        const words = nameCand.split(/\s+/).filter(Boolean);
        if (words.length >= 2 && words.length <= 6 && /^[A-Z][a-z]/.test(words[0])) {
          name = nameCand;
          continue;
        }
      }
    }

    if (!graduationYear) {
      const anyYear = extractedText.match(/\b((?:19|20)\d{2})\b/);
      if (anyYear) graduationYear = anyYear[1].trim();
    }
  }

  return { name, institute, percentage, department, graduationYear };
}

/**
 * Extract raw text and 5 verification fields from an uploaded marksheet/document.
 */
async function extractDocumentFields(filePath, originalName, fileBuffer = null, allowOcrWithoutEnv = false) {
  const extractedText = await extractTextFromDocument(filePath, originalName, fileBuffer, allowOcrWithoutEnv);
  const fields = extractFieldsFromText(extractedText);
  return { extractedText, fields };
}

module.exports = {
  scrapeAlumni,
  fetchAndExtract,
  extractTextFromDocument,
  extractFieldsFromText,
  extractDocumentFields,
  extractionCapabilities: {
    pdfParseAvailable: !!pdfParse,
    tesseractAvailable: !!tesseract,
  },
};

