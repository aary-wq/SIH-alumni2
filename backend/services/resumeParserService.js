const zlib = require('zlib');
const { spawn } = require('child_process');

let pdfParsePath = null;
try {
  pdfParsePath = require.resolve('pdf-parse');
} catch {
  pdfParsePath = null;
}

const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Extracts text from a PDF buffer in a short-lived child process so malformed PDFs
 * never corrupt pdf.js module state for subsequent uploads in the main Express server.
 */
function extractTextFromPdfBuffer(buffer, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (!pdfParsePath) {
      return reject(new Error('PDF parser is unavailable on the server.'));
    }
    if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, 64).toString('latin1').includes('%PDF-')) {
      return reject(new Error('Invalid PDF file signature.'));
    }

    const script = `
      const pdfParse = require(${JSON.stringify(pdfParsePath)});
      const chunks = [];
      process.stdin.on('data', (c) => chunks.push(c));
      process.stdin.on('end', async () => {
        try {
          const data = await pdfParse(Buffer.concat(chunks));
          process.stdout.write(JSON.stringify({ ok: true, text: data?.text || '' }));
        } catch (err) {
          process.stdout.write(JSON.stringify({ ok: false, error: err?.message || 'PDF parse error' }));
        }
      });
    `;

    const child = spawn(process.execPath, ['-e', script], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('PDF parsing timed out.'));
      }
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const res = JSON.parse(stdout);
        if (res.ok) return resolve(res.text || '');
        return reject(new Error(res.error || 'Failed to parse PDF.'));
      } catch {
        return reject(new Error('Failed to parse PDF output.'));
      }
    });

    child.stdin.write(buffer);
    child.stdin.end();
  });
}

/**
 * Minimal dependency-free DOCX text extractor.
 * Locates "word/document.xml" inside the ZIP container via local file headers / central directory
 * and extracts <w:t> and paragraph break text cleanly using built-in Node zlib.
 */
function extractTextFromDocxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 30 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error('Invalid DOCX file signature.');
  }

  // Locate End of Central Directory (PK\x05\x06) scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer[i] === 0x50 && buffer[i + 1] === 0x4b && buffer[i + 2] === 0x05 && buffer[i + 3] === 0x06) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Corrupted DOCX archive (missing central directory).');
  }

  const cdEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;
  let documentXmlBuffer = null;

  for (let idx = 0; idx < cdEntries && pos + 46 <= buffer.length; idx++) {
    if (buffer[pos] !== 0x50 || buffer[pos + 1] !== 0x4b || buffer[pos + 2] !== 0x01 || buffer[pos + 3] !== 0x02) {
      break;
    }
    const compressionMethod = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const fileNameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const fileName = buffer.toString('utf8', pos + 46, pos + 46 + fileNameLen);

    if (fileName === 'word/document.xml') {
      const lfhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const lfhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      const slice = buffer.subarray(dataStart, dataStart + compressedSize);
      if (compressionMethod === 0) {
        documentXmlBuffer = slice;
      } else if (compressionMethod === 8) {
        documentXmlBuffer = zlib.inflateRawSync(slice);
      } else {
        throw new Error(`Unsupported DOCX compression method: ${compressionMethod}`);
      }
      break;
    }

    pos += 46 + fileNameLen + extraLen + commentLen;
  }

  if (!documentXmlBuffer) {
    throw new Error('Could not find document content inside the DOCX file.');
  }

  const xml = documentXmlBuffer.toString('utf8');
  const withNewlines = xml
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<w:tab\b[^>]*\/>/gi, ' ')
    .replace(/<w:br\b[^>]*\/>/gi, '\n');

  const textRuns = [];
  const runRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|\n/g;
  let match;
  while ((match = runRe.exec(withNewlines)) !== null) {
    if (match[0] === '\n') {
      textRuns.push('\n');
    } else {
      const decoded = match[1]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
      textRuns.push(decoded);
    }
  }

  return textRuns.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const RESUME_SECTION_RE =
  /\b(experience|work\s+history|employment|education|projects?|skills?|technical\s+skills|summary|objective|profile|internship|internships|certifications?|achievements?|publications?|languages?|b\.?tech|b\.?e\.?|m\.?tech|bachelor|master|university|college|cgpa|gpa|github\.com|linkedin\.com|portfolio)\b/gi;

const ANTI_RESUME_DOC_SIGNALS = [
  /\b(invoice|bill\s+to|subtotal|tax\s+amount|grand\s+total|gstin|receipt\s+no)\b/i,
  /\b(statement\s+of\s+marks|mark\s*sheet|lorem\s+ipsum)\b/i,
  /\b(chapter\s+\d+|results\s+and\s+discussion|experimental\s+setup|ablation\s+study)\b/i,
  /\b(unit\s+testing|integration\s+testing|test\s+id|actual\s+output|expected\s+output)\b/i,
  /\btable\s+\d+\.\d+\b/i,
];

function validateResumeContent(rawText) {
  const clean = String(rawText || '').replace(/\u0000/g, '').replace(/\r/g, '').trim();
  if (clean.length < 120) {
    return {
      valid: false,
      message: 'Uploaded file contains too little readable text to be a valid resume. Please upload a complete PDF or DOCX resume.',
    };
  }

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 25) {
    return {
      valid: false,
      message: 'Uploaded file does not appear to contain sufficient resume details. Please upload a valid resume.',
    };
  }

  const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(clean);
  const hasPhone = /(\+?\d[\d\s\-()]{7,15}\d)/.test(clean);
  const hasProfileLink = /(linkedin\.com|github\.com)/i.test(clean);
  const hasContactSignal = hasEmail || hasPhone || hasProfileLink;

  const antiHits = ANTI_RESUME_DOC_SIGNALS.filter((re) => re.test(clean)).length;
  if (antiHits >= 2 || (antiHits >= 1 && !hasContactSignal)) {
    return {
      valid: false,
      message: 'Uploaded document does not appear to be a candidate resume. Please upload your personal resume in PDF or DOCX format.',
    };
  }

  const sectionMatches = new Set((clean.match(RESUME_SECTION_RE) || []).map((s) => s.toLowerCase()));

  if (sectionMatches.size < 2 && !(sectionMatches.size >= 1 && hasContactSignal)) {
    return {
      valid: false,
      message:
        'Uploaded document does not resemble a candidate resume (missing typical sections such as Skills, Education, Experience, or Projects).',
    };
  }

  // Require either contact info or strong core resume structure (Education + Skills/Experience/Projects)
  const hasCoreResumePair =
    /\beducation\b/i.test(clean) && /\b(skills?|experience|projects?|internship)\b/i.test(clean);
  if (!hasContactSignal && !hasCoreResumePair) {
    return {
      valid: false,
      message:
        'Uploaded document does not look like a candidate resume (missing contact details and standard resume sections).',
    };
  }

  // Cap context sent to LLM cleanly while preserving key content
  const boundedText = clean.slice(0, 6000);
  return {
    valid: true,
    extractedText: boundedText,
    wordCount: words.length,
    detectedSignals: [...sectionMatches].slice(0, 12),
  };
}

async function parseAndValidateResumeFile(file) {
  if (!file || !file.buffer) {
    return { valid: false, message: 'No resume file provided.' };
  }
  if (file.size > MAX_RESUME_BYTES) {
    return { valid: false, message: 'Resume file exceeds the 5 MB limit.' };
  }

  const origName = String(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();

  const isPdf = origName.endsWith('.pdf') || mime === 'application/pdf';
  const isDocx =
    origName.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  if (!isPdf && !isDocx) {
    return {
      valid: false,
      message: 'Unsupported file format. Only PDF and DOCX resume files are accepted.',
    };
  }

  let extractedText = '';
  try {
    if (isPdf) {
      if (!pdfParsePath) {
        return { valid: false, message: 'PDF parser is unavailable on the server.' };
      }
      extractedText = await extractTextFromPdfBuffer(file.buffer);
    } else {
      extractedText = extractTextFromDocxBuffer(file.buffer);
    }
  } catch (err) {
    return {
      valid: false,
      message: `Failed to read the uploaded ${isPdf ? 'PDF' : 'DOCX'} file. Please ensure it is not corrupted or password-protected.`,
    };
  }

  const check = validateResumeContent(extractedText);
  if (!check.valid) return check;

  return {
    valid: true,
    fileName: file.originalname,
    extractedText: check.extractedText,
    wordCount: check.wordCount,
    detectedSignals: check.detectedSignals,
  };
}

module.exports = {
  parseAndValidateResumeFile,
  extractTextFromDocxBuffer,
  validateResumeContent,
  MAX_RESUME_BYTES,
};
