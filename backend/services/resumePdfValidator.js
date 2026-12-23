const { spawn } = require('child_process');

let pdfParsePath = null;
try {
  pdfParsePath = require.resolve('pdf-parse');
} catch {
  pdfParsePath = null;
}

const MAX_RESUME_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

const RESUME_SECTION_RE =
  /\b(experience|work\s+history|employment|education|projects?|skills?|technical\s+skills|summary|objective|profile|internship|internships|certifications?|achievements?|publications?|languages?|b\.?tech|b\.?e\.?|m\.?tech|b\.?sc|m\.?sc|bachelor|master|university|college|cgpa|gpa|github\.com|linkedin\.com|portfolio)\b/gi;

const CORE_RESUME_SECTIONS_RE =
  /\b(experience|work\s+history|employment|education|projects?|skills?|technical\s+skills|internship|internships|summary|objective)\b/gi;

const INVOICE_DOC_RE =
  /\b(invoice\s*(?:#|no\.?|number|:)|tax\s+invoice|bill\s+to|ship\s+to|subtotal|tax\s+amount|gstin|igst|cgst|sgst|grand\s+total|amount\s+due|receipt\s+no\.?|purchase\s+order)\b/i;

const CERTIFICATE_DOC_RE =
  /\b(this\s+is\s+to\s+certify\s+that|certificate\s+of\s+(?:completion|achievement|participation|appreciation|excellence|merit|attendance)|hereby\s+awarded\s+to|has\s+successfully\s+completed\s+the\s+(?:course|training|program|workshop|internship)|authorized\s+signatory|verifiable\s+certificate)\b/i;

const ACADEMIC_PAPER_SIGNAL_RE =
  /(?:^\s*abstract\s*[:\n]|\b(1\.?\s+introduction|literature\s+review|experimental\s+setup|ablation\s+study|results\s+and\s+discussion|ieee\s+transactions|arxiv:|doi:\s*10\.\d+)\b|^\s*references\s*$)/im;

const ACADEMIC_STRUCTURE_RE =
  /\b(chapter\s+\d+|table\s+\d+\.\d+|figure\s+\d+\.\d+|statement\s+of\s+marks|mark\s*sheet|unit\s+testing|integration\s+testing|lorem\s+ipsum)\b/i;

const BLOCKED_NON_PDF_EXT_RE =
  /\.(docx?|txt|rtf|odt|jpe?g|png|gif|webp|bmp|svg|csv|xlsx?|pptx?|html?|md|json|zip)$/i;

/**
 * Runs pdf-parse in a short-lived child process so corrupted PDFs cannot
 * crash or taint pdf.js state inside the main Express process.
 */
function inspectPdfBufferInChild(buffer, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (!pdfParsePath) {
      return reject(new Error('PDF parser is unavailable on the server.'));
    }

    const script = `
      const pdfParse = require(${JSON.stringify(pdfParsePath)});
      const chunks = [];
      process.stdin.on('data', (c) => chunks.push(c));
      process.stdin.on('end', async () => {
        try {
          const data = await pdfParse(Buffer.concat(chunks));
          process.stdout.write(JSON.stringify({
            ok: true,
            numpages: Number(data?.numpages || 0),
            text: typeof data?.text === 'string' ? data.text : '',
            info: data?.info || null,
          }));
        } catch (err) {
          process.stdout.write(JSON.stringify({
            ok: false,
            name: err?.name || 'Error',
            error: err?.message || 'PDF parse error',
          }));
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
        if (res.ok) {
          return resolve({
            numpages: res.numpages,
            text: res.text,
            info: res.info,
          });
        }
        const err = new Error(res.error || 'Failed to parse PDF.');
        err.pdfErrorName = res.name;
        return reject(err);
      } catch {
        return reject(new Error('Failed to parse PDF output.'));
      }
    });

    child.stdin.write(buffer);
    child.stdin.end();
  });
}

function hasPdfMagicAndStructure(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 256) {
    return { valid: false, reason: 'Uploaded PDF file is empty or too small to be a valid document.' };
  }

  const head = buffer.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF-')) {
    return {
      valid: false,
      reason: 'Invalid file content. Only genuine PDF documents are allowed (non-PDF or renamed files are rejected).',
    };
  }

  const tail = buffer.subarray(Math.max(0, buffer.length - 4096)).toString('latin1');
  const fullLatin = buffer.toString('latin1');
  const hasEndMarker = tail.includes('%%EOF') || fullLatin.includes('%%EOF');
  const hasPdfObjects = /\d+\s+\d+\s+obj\b/.test(fullLatin) && fullLatin.includes('endobj');

  if (!hasEndMarker && !hasPdfObjects) {
    return {
      valid: false,
      reason: 'The uploaded PDF appears incomplete or corrupted. Please re-export a valid PDF resume.',
    };
  }

  return { valid: true };
}

function isEncryptedPdfBuffer(buffer) {
  const raw = buffer.toString('latin1');
  // Look for standard PDF /Encrypt dictionary entry in trailer/catalog
  return /(?:^|[\s<\[\/])\/Encrypt\b/.test(raw) && !/\/Encrypt\s+null\b/i.test(raw);
}

function hasEmbeddedScannedVisualContent(buffer) {
  const raw = buffer.toString('latin1');
  const hasImageOrXObject =
    /\/Subtype\s*\/Image\b/.test(raw) ||
    /\/XObject\b/.test(raw) ||
    /\/(DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)\b/.test(raw);
  return hasImageOrXObject && buffer.length >= 2500;
}

/**
 * Validates extracted text locally so invoices, certificates, academic papers,
 * test documents, or empty text are rejected BEFORE invoking Gemini.
 */
function classifyExtractedResumeText(rawText) {
  const clean = String(rawText || '').replace(/\u0000/g, '').replace(/\r/g, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);

  if (clean.length < 120 || words.length < 25) {
    return {
      valid: false,
      message:
        'The uploaded PDF contains too little readable text to be a valid candidate resume. Please upload a complete PDF resume.',
    };
  }

  const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(clean);
  const hasPhone = /(\+?\d[\d\s\-()]{7,15}\d)/.test(clean);
  const hasProfileLink = /(linkedin\.com|github\.com)/i.test(clean);
  const hasContactSignal = hasEmail || hasPhone || hasProfileLink;

  const coreSections = new Set(
    (clean.match(CORE_RESUME_SECTIONS_RE) || []).map((s) => s.toLowerCase())
  );
  const allResumeSignals = new Set(
    (clean.match(RESUME_SECTION_RE) || []).map((s) => s.toLowerCase())
  );

  // 1. Invoice / receipt detection
  const invoiceMatches = clean.match(new RegExp(INVOICE_DOC_RE.source, 'gi')) || [];
  if (invoiceMatches.length >= 2 || (invoiceMatches.length >= 1 && coreSections.size < 2)) {
    return {
      valid: false,
      message:
        'The uploaded PDF appears to be an invoice or billing receipt rather than a resume. Please upload your candidate resume in PDF format.',
    };
  }

  // 2. Standalone certificate detection
  if (CERTIFICATE_DOC_RE.test(clean) && coreSections.size < 2) {
    return {
      valid: false,
      message:
        'The uploaded PDF appears to be a certificate rather than a resume. Please upload your complete candidate resume in PDF format.',
    };
  }

  // 3. Academic paper / project report / test sheet detection
  const academicSignals = clean.match(new RegExp(ACADEMIC_PAPER_SIGNAL_RE.source, 'gim')) || [];
  const hasAcademicStructure = ACADEMIC_STRUCTURE_RE.test(clean);
  if (
    (academicSignals.length >= 2 || hasAcademicStructure) &&
    !(coreSections.has('skills') && (coreSections.has('experience') || coreSections.has('education')))
  ) {
    return {
      valid: false,
      message:
        'The uploaded PDF appears to be an academic paper, report, or non-resume document. Please upload your personal resume in PDF format.',
    };
  }

  // 4. General resume structure check
  if (allResumeSignals.size < 2 && !(allResumeSignals.size >= 1 && hasContactSignal)) {
    return {
      valid: false,
      message:
        'The uploaded PDF does not appear to be a candidate resume (missing standard sections such as Skills, Education, Experience, or Projects).',
    };
  }

  if (!hasContactSignal && coreSections.size < 2) {
    return {
      valid: false,
      message:
        'The uploaded PDF lacks typical resume details (contact information and core sections like Skills, Education, Experience, or Projects).',
    };
  }

  return {
    valid: true,
    extractedText: clean.slice(0, 14000),
    wordCount: words.length,
    detectedSignals: [...allResumeSignals].slice(0, 12),
  };
}

/**
 * Strictly validates an uploaded PDF resume for the AI Resume Analyzer.
 * Only PDF files are permitted. DOC/DOCX/TXT/Images, corrupted, encrypted,
 * blank, or identifiable non-resume PDFs are rejected prior to calling Gemini.
 */
async function validateUploadedResumePdf(file) {
  if (!file || !file.buffer) {
    return { valid: false, message: 'Please upload a PDF resume before clicking Analyze Resume.' };
  }

  const origName = String(file.originalname || '').trim();
  const lowerName = origName.toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase().trim();

  if (BLOCKED_NON_PDF_EXT_RE.test(lowerName)) {
    return {
      valid: false,
      message: 'Unsupported file format. Only PDF (.pdf) resume files are accepted; DOC, DOCX, TXT, and image files are not allowed.',
    };
  }

  if (!lowerName.endsWith('.pdf')) {
    return {
      valid: false,
      message: 'Unsupported file format. Please upload a valid resume in PDF (.pdf) format.',
    };
  }

  const allowedMimes = new Set(['application/pdf', 'application/x-pdf', 'application/octet-stream', '']);
  if (mime && !allowedMimes.has(mime)) {
    return {
      valid: false,
      message: `Unsupported file type (${mime}). Only PDF resume files are accepted.`,
    };
  }

  if (file.size === 0 || file.buffer.length === 0) {
    return { valid: false, message: 'The uploaded PDF file is empty. Please upload a readable resume PDF.' };
  }

  if (file.size > MAX_RESUME_PDF_BYTES || file.buffer.length > MAX_RESUME_PDF_BYTES) {
    return { valid: false, message: 'Resume PDF exceeds the 10 MB size limit.' };
  }

  const magicCheck = hasPdfMagicAndStructure(file.buffer);
  if (!magicCheck.valid) {
    return { valid: false, message: magicCheck.reason };
  }

  if (isEncryptedPdfBuffer(file.buffer)) {
    return {
      valid: false,
      message: 'The uploaded PDF is password-protected or encrypted. Please remove password protection and upload an unlocked PDF.',
    };
  }

  let parsedPdf;
  try {
    parsedPdf = await inspectPdfBufferInChild(file.buffer);
  } catch (err) {
    const errText = `${err?.pdfErrorName || ''} ${err?.message || ''}`.toLowerCase();
    if (/password|encrypt/.test(errText)) {
      return {
        valid: false,
        message: 'The uploaded PDF is password-protected or encrypted. Please upload an unlocked PDF resume.',
      };
    }
    return {
      valid: false,
      message: 'Unable to read the uploaded PDF. It may be corrupted or damaged; please re-export and try again.',
    };
  }

  const pageCount = Math.max(0, Number(parsedPdf?.numpages || 0));
  if (pageCount < 1) {
    return {
      valid: false,
      message: 'The uploaded PDF contains zero pages or an invalid page tree.',
    };
  }

  const cleanText = String(parsedPdf?.text || '').replace(/\u0000/g, '').replace(/\r/g, '').trim();

  // Case A: Standard text-searchable PDF -> validate resume content strictly before Gemini
  if (cleanText.length >= 80) {
    const textCheck = classifyExtractedResumeText(cleanText);
    if (!textCheck.valid) {
      return textCheck;
    }

    return {
      valid: true,
      fileName: origName || 'resume.pdf',
      pageCount,
      isScannedPdf: false,
      extractedText: textCheck.extractedText,
      wordCount: textCheck.wordCount,
      detectedSignals: textCheck.detectedSignals,
    };
  }

  // Case B: Low/empty extractable text -> allow genuine scanned/image PDFs for Gemini PDF visual understanding,
  // while rejecting truly blank or contentless PDFs locally before any API request.
  if (hasEmbeddedScannedVisualContent(file.buffer)) {
    return {
      valid: true,
      fileName: origName || 'resume.pdf',
      pageCount,
      isScannedPdf: true,
      extractedText: cleanText,
      wordCount: cleanText ? cleanText.split(/\s+/).filter(Boolean).length : 0,
      detectedSignals: ['scanned_pdf_visual'],
    };
  }

  return {
    valid: false,
    message:
      'The uploaded PDF appears to be blank or lacks readable resume content. Please upload a valid text-based or clearly scanned PDF resume.',
  };
}

module.exports = {
  MAX_RESUME_PDF_BYTES,
  hasPdfMagicAndStructure,
  isEncryptedPdfBuffer,
  hasEmbeddedScannedVisualContent,
  classifyExtractedResumeText,
  validateUploadedResumePdf,
};
