const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const cloudinary = require("cloudinary").v2;
const User = require("../models/User");
const Connection = require("../models/Connection");
const Job = require("../models/Job");
const Message = require("../models/Message");
const { 
  sendJobRecommendationNotification,
  sendJobPostingConfirmation,
  sendJobApplicationNotification 
} = require("../services/notificationService");
const {
  buildUniversityMatchRegex,
  createNotificationsForRecipients,
  formatNotificationForClient,
  normalizeUniversity,
} = require("../services/platformNotificationService");
const {
  normalizeJobSkills,
  calculateSkillMatch,
} = require("../services/jobMatchingService");

const router = express.Router();

//  Cloudinary Config 
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

//  Multer Config for Local Storage
const localStorage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadPath = file.fieldname === 'documentFile' || file.fieldname === 'documentLink' 
      ? path.join(__dirname, '../uploads/documents') 
      : path.join(__dirname, '../uploads/profiles');
    
    // Ensure directory exists
    if (!fs.existsSync(uploadPath)) {
      fs.mkdirSync(uploadPath, { recursive: true });
    }
    cb(null, uploadPath);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage: localStorage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: function (req, file, cb) {
    // Allow common document and image formats
  const allowedTypes = /pdf|doc|docx|jpg|jpeg|png|csv|xls|xlsx/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (mimetype && extname) {
      return cb(null, true);
    } else {
  cb(new Error('Invalid file type. Only PDF, DOC, DOCX, CSV, XLS, XLSX, JPG, JPEG, PNG files are allowed.'));
    }
  }
});

const { sha256Buffer } = require('../utils/hashUtil');
let pdfParse = null;
try { pdfParse = require('pdf-parse'); } catch(e) { console.warn('pdf-parse not available; PDF text fallback disabled') }
let tesseract = null;
try { tesseract = require('tesseract.js'); } catch(e) { console.warn('tesseract.js not available; OCR fallback disabled') }
const contractService = require('../services/contractService');
const AdminDocument = require('../models/AdminDocument');
const Notification = require('../models/Notification');
const AdminRecord = require('../models/AdminRecord');
const mongoose = require('mongoose');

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

// Helper: extract raw text from PDF or image document using pdf-parse or Tesseract OCR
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

// Helper: extract 5 verification fields from document text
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

async function extractDocumentFields(filePath, originalName, fileBuffer = null, allowOcrWithoutEnv = false) {
  const extractedText = await extractTextFromDocument(filePath, originalName, fileBuffer, allowOcrWithoutEnv);
  const fields = extractFieldsFromText(extractedText);
  return { extractedText, fields };
}

// Helper: extract normalized text and return textHash (0x...) or null
async function computeTextHashForFile(filePath, originalName) {
  try {
    const text = await extractTextFromDocument(filePath, originalName, null, false);
    if (text) {
      const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
      return '0x' + sha256Buffer(Buffer.from(normalized));
    }
  } catch (err) {
    console.warn('computeTextHashForFile error', err);
  }
  return null;
}

// Simple Levenshtein distance (iterative, low-memory)
function levenshtein(a, b) {
  if (!a) return b ? b.length : 0;
  if (!b) return a.length;
  const alen = a.length; const blen = b.length;
  const v0 = new Array(blen + 1);
  const v1 = new Array(blen + 1);
  for (let j = 0; j <= blen; j++) v0[j] = j;
  for (let i = 0; i < alen; i++) {
    v1[0] = i + 1;
    for (let j = 0; j < blen; j++) {
      const cost = a[i] === b[j] ? 0 : 1;
      v1[j + 1] = Math.min(v1[j] + 1, v0[j + 1] + 1, v0[j] + cost);
    }
    for (let j = 0; j <= blen; j++) v0[j] = v1[j];
  }
  return v1[blen];
}

function similarityScore(a, b) {
  if (!a && !b) return 1;
  const la = a ? a.length : 0;
  const lb = b ? b.length : 0;
  const max = Math.max(la, lb);
  if (max === 0) return 1;
  const dist = levenshtein(a, b);
  return 1 - dist / max;
}

/**
 * Compute canonical 5-field SHA-256 hash (name, institute, percentage, department, graduationYear).
 */
function computeNormalizedRecordHash(name, institute, percentage, department, graduationYear) {
  const normalized = `${name}|${institute}|${percentage}|${department}|${graduationYear}`
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return '0x' + sha256Buffer(Buffer.from(normalized));
}

async function ensureRecordHashStored(recordHash) {
  if (!recordHash) return false;
  const alreadyStored = await contractService.isDocumentHashStored(recordHash);
  if (!alreadyStored) {
    await contractService.storeDocumentHash(recordHash);
  }
  return true;
}

/**
 * Initial signup-vs-verification check for email and graduationYear.
 */
async function verifyInitialSignupDetails(email, docGraduationYear, enteredGraduationYear) {
  const registeredUser = await User.findOne({ email: email.toLowerCase().trim() });
  if (!registeredUser) {
    return {
      ok: false,
      status: 404,
      message: 'Email does not match any registered user. Please enter the same email used in the signup form.',
    };
  }

  if (registeredUser.graduationYear) {
    const regYear = String(registeredUser.graduationYear).trim();
    if (docGraduationYear && String(docGraduationYear).trim() !== regYear) {
      return {
        ok: false,
        status: 400,
        message: `Graduation year is wrong. Document shows ${docGraduationYear}, which does not match your signup graduation year (${regYear}).`,
      };
    }
    if (enteredGraduationYear && String(enteredGraduationYear).trim() !== regYear) {
      return {
        ok: false,
        status: 400,
        message: `Graduation year is wrong. Entered graduation year (${enteredGraduationYear}) does not match your signup graduation year (${regYear}).`,
      };
    }
  }

  return { ok: true, user: registeredUser };
}

// Fuzzy-find AdminRecord candidate by looking up by institute/percentage/graduationYear tokens, then scoring 5 fields
async function fuzzyFindAdminRecord(name, institute, percentage, department, graduationYear, threshold = 0.82) {
  // Helper: normalize name (strip honorifics, reorder "Last, First" to "First Last")
  function normalizeName(s) {
    if (!s) return '';
    let v = s.replace(/\s+/g, ' ').trim();
    // strip common honorifics
    v = v.replace(/^((mr|mrs|ms|miss|dr|prof|sir|smt|shri)\.?:?\s+)/i, '');
    v = v.replace(/,\s*/g, ',');
    // reorder Last, First => First Last
    if (/,/.test(v)) {
      const parts = v.split(',').map(p=>p.trim());
      if (parts.length >= 2) v = parts.slice(1).concat(parts[0]).join(' ');
    }
    return v.toLowerCase();
  }

  function normalizeInstitute(s) {
    if (!s) return '';
    let v = s.replace(/\s+/g, ' ').trim().toLowerCase();
    // remove common suffix words
    v = v.replace(/\b(university|college|institute|center|centre|school|dept|department)\b/g, '');
    // collapse extra spaces
    v = v.replace(/\s+/g, ' ').trim();
    return v;
  }

  function normalizePercent(s) {
    if (s === undefined || s === null) return '';
    const str = String(s).replace(/[^0-9\.\-]/g, '').trim();
    return str;
  }

  function normalizeDepartment(s) {
    if (!s) return '';
    let v = String(s).replace(/\s+/g, ' ').trim().toLowerCase();
    v = v.replace(/^(department|dept\.?)\s+(of\s+)?/i, '');
    return v.replace(/\s+/g, ' ').trim();
  }

  function normalizeYear(s) {
    if (s === undefined || s === null) return '';
    const m = String(s).match(/\b((?:19|20)\d{2})\b/);
    return m ? m[1] : String(s).replace(/\s+/g, '').trim();
  }

  // Normalize inputs
  const nName = normalizeName(name || '');
  const nInstitute = normalizeInstitute(institute || '');
  const nPercentage = normalizePercent(percentage);
  const nDepartment = normalizeDepartment(department || '');
  const nGraduationYear = normalizeYear(graduationYear);

  // Build a regex from first 4 words of institute to narrow search
  const instTokens = nInstitute.split(/\s+/).filter(Boolean).slice(0,4).join(' ');
  const instRegex = instTokens ? new RegExp(instTokens.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;

  const orFilters = [];
  if (instRegex) orFilters.push({ institute: { $regex: instRegex } });
  if (nPercentage) orFilters.push({ percentage: nPercentage });
  if (nGraduationYear) orFilters.push({ graduationYear: nGraduationYear });
  // fallback: search recent records if nothing else
  const query = orFilters.length ? { $or: orFilters } : {};

  let candidates = await AdminRecord.find(query).limit(500).lean();
  if (!candidates || candidates.length === 0) {
    // widen search to small sample (most recent 500)
    candidates = await AdminRecord.find({}).sort({ createdAt: -1 }).limit(500).lean();
  }

  let best = null;
  let bestScore = 0;
  // Weigh all 5 verification components
  const weights = { name: 0.28, institute: 0.20, percentage: 0.09, department: 0.21, graduationYear: 0.22 };

  for (const c of candidates) {
    const candName = normalizeName(c.name || '');
    const candInst = normalizeInstitute(c.institute || '');
    const candPerc = normalizePercent(c.percentage || '');
    const candDept = normalizeDepartment(c.department || '');
    const candYear = normalizeYear(c.graduationYear || '');

    // Name similarity (fuzzy)
    const nameScore = candName && nName ? similarityScore(nName, candName) : (nName || candName ? 0 : 1);
    // Institute similarity (fuzzy)
    const instScore = candInst && nInstitute ? similarityScore(nInstitute, candInst) : (nInstitute || candInst ? 0 : 1);
    // Department similarity (fuzzy)
    const deptScore = candDept && nDepartment ? similarityScore(nDepartment, candDept) : (nDepartment || candDept ? 0 : 1);
    // Graduation year similarity (exact match when 4-digit years are present)
    const yearScore = candYear && nGraduationYear
      ? (candYear === nGraduationYear ? 1 : 0)
      : (nGraduationYear || candYear ? 0 : 1);

    // Percentage: exact or small numeric tolerance
    let percScore = 0;
    if (!nPercentage && !candPerc) percScore = 1;
    else if (nPercentage && candPerc) {
      const a = parseFloat(nPercentage);
      const b = parseFloat(candPerc);
      if (!isNaN(a) && !isNaN(b)) {
        const diff = Math.abs(a - b);
        // tolerant up to 2 percentage points by score mapping
        if (diff === 0) percScore = 1;
        else if (diff <= 1) percScore = 0.9;
        else if (diff <= 2) percScore = 0.75;
        else percScore = 0;
      } else {
        percScore = nPercentage === candPerc ? 1 : 0;
      }
    }

    const overall =
      (nameScore * weights.name) +
      (instScore * weights.institute) +
      (percScore * weights.percentage) +
      (deptScore * weights.department) +
      (yearScore * weights.graduationYear);

    // Prefer matches where name+institute are both strong even if percentage is missing
    const nameInstCombined = (nameScore + instScore) / 2;
    const nameInstPreferred = nameInstCombined >= 0.78 && (nameScore >= 0.72 || instScore >= 0.72);

    // Require department and graduationYear to also pass when present so wrong dept/year cannot be masked by other fields
    const deptOk = !(nDepartment && candDept) || deptScore >= 0.78;
    const yearOk = !(nGraduationYear && candYear) || yearScore === 1;

    const score = overall;
    if (deptOk && yearOk && ((nameInstPreferred && score >= (threshold - 0.02)) || score >= threshold)) {
      // return best immediate match
      return { record: c, score };
    }
    if (deptOk && yearOk && score > bestScore) { bestScore = score; best = c; }
  }

  if (best && bestScore >= threshold) return { record: best, score: bestScore };
  return null;
}

// Register Route
router.post(
  "/register",
  upload.fields([
    { name: "documentFile", maxCount: 1 }, // mandatory
    { name: "profileUrl", maxCount: 1 },   // optional
  ]),
  async (req, res) => {
    try {
      const {
        firstName,
        lastName,
        universityName,
        role,
        email,
        password,
        contactNumber,
        graduationYear,
        major,
        currentCompany,
      } = req.body;

      const allowedRoles = new Set(['student', 'alumni', 'employer', 'admin']);
      if (!role || !allowedRoles.has(role)) {
        return res.status(400).json({ message: "Valid user role is required" });
      }
      const requiresMarksheet = role === 'student' || role === 'alumni';

      let documentLink = "";
      let profileLink = "";

      // Document - mandatory ONLY for student and alumni (never required for employer or admin)
      let documentHash = null;
      if (requiresMarksheet) {
        if (req.files && req.files.documentFile && req.files.documentFile[0]) {
          try {
            const file = req.files.documentFile[0];
            console.log('Uploading document file:', file.originalname);
            documentLink = `/api/users/file/${file.filename}`;

            try {
              const fileBuffer = fs.readFileSync(file.path);
              documentHash = '0x' + sha256Buffer(fileBuffer);
            } catch (hashErr) {
              console.warn('Failed to compute document hash during registration', hashErr);
              documentHash = null;
            }
          } catch (uploadError) {
            console.error("Error processing document:", uploadError);
            return res.status(500).json({ message: "Failed to upload document" });
          }
        } else {
          return res.status(400).json({ message: "Marksheet document file is required for Student and Alumni signup" });
        }
      }

      // Profile - optional (now using local storage)
      if (req.files && req.files.profileUrl) {
        try {
          const file = req.files.profileUrl[0];
          console.log('Uploading profile file:', file.originalname);
          console.log('File path:', file.path);
          console.log('File filename:', file.filename);
          
          profileLink = `/api/users/file/${file.filename}`;
          console.log("Profile uploaded successfully to local storage:", profileLink);
        } catch (uploadError) {
          console.error("Error processing profile picture:", uploadError);
          // Don't fail registration for optional profile picture
          profileLink = "";
        }
      }

      // Check if user exists
      const exists = await User.findOne({ email });
      if (exists) return res.status(400).json({ message: "User already exists" });

      // Hash Password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Save User (include documentHash and currentCompany when available)
      const effectiveInstitution = (universityName || currentCompany || (role === 'employer' ? 'Independent Employer' : '')).trim();
      const newUser = await User.create({
        firstName,
        lastName,
        universityName: effectiveInstitution,
        role,
        email,
        password: hashedPassword,
        contactNumber,
        documentLink: requiresMarksheet ? documentLink : "",
        documentHash: requiresMarksheet ? (documentHash || undefined) : undefined,
        profileUrl: profileLink, // empty string if not uploaded
        graduationYear: graduationYear || "",
        major: major || "",
        currentCompany: role === 'employer' ? (currentCompany || effectiveInstitution) : undefined,
      });

      // JWT Token
      const token = jwt.sign({ id: newUser._id }, process.env.JWT_SECRET, {
        expiresIn: "7d",
      });

      res.json({
        token,
        user: {
          id: newUser._id,
          _id: newUser._id,
          email: newUser.email,
          firstName: newUser.firstName,
          lastName: newUser.lastName,
          universityName: newUser.universityName,
          role: newUser.role,
          contactNumber: newUser.contactNumber,
          documentLink: newUser.documentLink,
          profileUrl: newUser.profileUrl,
          graduationYear: newUser.graduationYear,
          major: newUser.major,
          currentCompany: newUser.currentCompany,
        },
      });

      // Notify institution admins about new Student/Alumni registrations requiring review
      if (requiresMarksheet && effectiveInstitution) {
        try {
          const uniRegex = buildUniversityMatchRegex(effectiveInstitution);
          const matchingAdmins = uniRegex
            ? await User.find({ role: 'admin', universityName: uniRegex }).select('_id role universityName')
            : [];
          await createNotificationsForRecipients({
            recipients: matchingAdmins,
            type: 'new_registration',
            category: 'admin',
            title: 'New User Registration',
            message: `${firstName} ${lastName} registered as ${role} from ${effectiveInstitution}.`,
            universityName: effectiveInstitution,
            eventKeyPrefix: `reg_${newUser._id}`,
            payload: {
              userId: newUser._id,
              email,
              role,
              universityName: effectiveInstitution,
              documentHash,
              documentLink,
            },
            io: req.app.get('io'),
          });
        } catch (notifyErr) {
          console.warn('Failed to create admin notification for new registration', notifyErr);
        }
      }
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: "Server error" });
    }
  }
);


//  Login Route 
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: "Invalid credentials" });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ message: "Invalid credentials" });

    // If user is an alumni and not verified, block login and notify
    if (user.role === 'alumni' && !user.isVerified) {
      return res.status(403).json({ message: 'Account pending admin verification. Please wait for approval.', role: user.role });
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: "7d",
    });

    res.json({
      token,
      user: {
        id: user._id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        universityName: user.universityName,
        role: user.role,
        contactNumber: user.contactNumber,
        documentLink: user.documentLink,
        profileUrl: user.profileUrl,
        graduationYear: user.graduationYear,
        major: user.major,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});


// EDIT Profile Route 
router.put(
  "/edit",
  upload.fields([
    { name: "documentLink", maxCount: 1 },
    { name: "profileUrl", maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const token = req.headers.authorization?.split(" ")[1];
      if (!token) {
        return res.status(401).json({ 
          message: "Authentication required", 
          requiresLogin: true 
        });
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (jwtError) {
        return res.status(401).json({ 
          message: "Invalid or expired token", 
          requiresLogin: true 
        });
      }

      const user = await User.findById(decoded.id);
      if (!user) {
        return res.status(404).json({ 
          message: "User not found", 
          requiresLogin: true 
        });
      }

      const {
        firstName,
        lastName,
        universityName,
        email,
        newPassword,
        contactNumber,
        graduationYear,
        about,
        website,
        location,
        currentPosition,
        currentCompany,
        skills,
        experience,
        education,
        awards,
        openToWork,
      } = req.body;

      // Debug: Log what we received
      console.log('Edit profile - received data types:', {
        skillsType: typeof skills,
        experienceType: typeof experience,
        educationType: typeof education,
        awardsType: typeof awards,
        skillsValue: skills,
        skillsLength: skills ? skills.length : 'N/A'
      });

      // validate contact number
      if (contactNumber === "") {
        return res.status(400).json({ message: "Contact number cannot be empty" });
      }

      // Handle file uploads using local storage
      let documentLink = user.documentLink;
      let profileLink = user.profileUrl;

      // Document upload - using local storage
      if (req.files?.documentLink) {
        try {
          const file = req.files.documentLink[0];
          console.log('Updating document file:', file.originalname);
          console.log('File path:', file.path);
          console.log('File filename:', file.filename);
          
          documentLink = `/api/users/file/${file.filename}`;
          console.log("Document updated successfully:", documentLink);
          // compute hash for the new document and store on user record
          try {
            const fileBuffer = fs.readFileSync(file.path);
            const newDocHash = '0x' + sha256Buffer(fileBuffer);
            user.documentHash = newDocHash;
            console.log('Computed new document hash on edit:', newDocHash);
            // Notify admins that this user updated their document
            try {
              await Notification.create({
                type: 'document_updated',
                message: `User ${user.email} updated their document`,
                payload: { userId: user._id, email: user.email, documentHash: newDocHash },
              });
            } catch (nErr) {
              console.warn('Failed to create document_updated notification', nErr);
            }
          } catch (hashErr) {
            console.warn('Failed to compute document hash during edit', hashErr);
          }
        } catch (uploadError) {
          console.error("Error updating document:", uploadError);
          return res.status(500).json({ message: "Failed to update document" });
        }
      }

      // Profile upload - using local storage
      if (req.files?.profileUrl) {
        try {
          const file = req.files.profileUrl[0];
          console.log('Updating profile file:', file.originalname);
          console.log('File path:', file.path);
          console.log('File filename:', file.filename);
          
          profileLink = `/api/users/file/${file.filename}`;
          console.log("Profile updated successfully:", profileLink);
        } catch (uploadError) {
          console.error("Error updating profile picture:", uploadError);
          return res.status(500).json({ message: "Failed to update profile picture" });
        }
      }

      // Detect any changes before saving
      const parsedOpenToWork =
        openToWork === undefined ? undefined : (openToWork === true || openToWork === 'true');

      const wantsToChange =
        (firstName !== undefined && firstName !== user.firstName) ||
        (lastName !== undefined && lastName !== user.lastName) ||
        (universityName !== undefined && universityName !== user.universityName) ||
        (email !== undefined && email !== user.email) ||
        (contactNumber !== undefined && contactNumber !== user.contactNumber) ||
        (graduationYear !== undefined && graduationYear !== user.graduationYear) ||
        (about !== undefined && about !== (user.about || '')) ||
        (website !== undefined && website !== (user.website || '')) ||
        (location !== undefined && location !== (user.location || '')) ||
        (currentPosition !== undefined && currentPosition !== (user.currentPosition || '')) ||
        (currentCompany !== undefined && currentCompany !== (user.currentCompany || '')) ||
        (parsedOpenToWork !== undefined && parsedOpenToWork !== user.openToWork) ||
        skills !== undefined ||
        experience !== undefined ||
        education !== undefined ||
        awards !== undefined ||
        Boolean(newPassword) ||
        (req.files?.documentLink && req.files.documentLink.length > 0) ||
        (req.files?.profileUrl && req.files.profileUrl.length > 0);

      if (!wantsToChange) {
        return res.json({ message: "Profile already up to date", user });
      }

      // ✅ Hash new password if provided
      let hashedPassword = user.password;
      if (newPassword) {
        hashedPassword = await bcrypt.hash(newPassword, 10);
      }

      // ✅ Apply updates
      if (firstName !== undefined && firstName !== '') user.firstName = firstName;
      if (lastName !== undefined && lastName !== '') user.lastName = lastName;
      if (universityName !== undefined) user.universityName = universityName;
      if (email !== undefined && email !== '') user.email = email;
      if (contactNumber !== undefined && contactNumber !== '') user.contactNumber = contactNumber;
      if (graduationYear !== undefined) user.graduationYear = graduationYear;
      user.documentLink = documentLink;
      user.profileUrl = profileLink;
      user.password = hashedPassword;

      // Update additional profile fields
      if (about !== undefined) user.about = about;
      if (website !== undefined) user.website = website;
      if (location !== undefined) user.location = location;
      if (currentPosition !== undefined) user.currentPosition = currentPosition;
      if (currentCompany !== undefined) user.currentCompany = currentCompany;
      if (parsedOpenToWork !== undefined) user.openToWork = parsedOpenToWork;
      if (skills !== undefined) {
        try {
          // Parse skills if it's a JSON string, otherwise use as-is
          let parsedSkills;
          if (typeof skills === 'string') {
            parsedSkills = JSON.parse(skills);
          } else if (Array.isArray(skills)) {
            parsedSkills = skills;
          } else {
            throw new Error('Skills must be an array or JSON string');
          }
          console.log('Processing skills data:', parsedSkills);
          user.skills = parsedSkills;
        } catch (error) {
          console.error('Error parsing skills:', error);
          console.error('Skills data received:', skills);
          console.error('Skills data type:', typeof skills);
          throw new Error('Invalid skills data format');
        }
      }
      if (experience !== undefined) {
        try {
          // Parse experience if it's a JSON string, otherwise use as-is
          let parsedExperience;
          if (typeof experience === 'string') {
            parsedExperience = JSON.parse(experience);
          } else if (Array.isArray(experience)) {
            parsedExperience = experience;
          } else {
            throw new Error('Experience must be an array or JSON string');
          }
          console.log('Processing experience data:', parsedExperience);
          user.experience = parsedExperience;
        } catch (error) {
          console.error('Error parsing experience:', error);
          throw new Error('Invalid experience data format');
        }
      }
      if (education !== undefined) {
        try {
          // Parse education if it's a JSON string, otherwise use as-is
          let parsedEducation;
          if (typeof education === 'string') {
            parsedEducation = JSON.parse(education);
          } else if (Array.isArray(education)) {
            parsedEducation = education;
          } else {
            throw new Error('Education must be an array or JSON string');
          }
          console.log('Processing education data:', parsedEducation);
          user.education = parsedEducation;
        } catch (error) {
          console.error('Error parsing education:', error);
          throw new Error('Invalid education data format');
        }
      }
      if (awards !== undefined) {
        try {
          // Parse awards if it's a JSON string, otherwise use as-is
          let parsedAwards;
          if (typeof awards === 'string') {
            parsedAwards = JSON.parse(awards);
          } else if (Array.isArray(awards)) {
            parsedAwards = awards;
          } else {
            throw new Error('Awards must be an array or JSON string');
          }
          console.log('Processing awards data:', parsedAwards);
          user.awards = parsedAwards;
        } catch (error) {
          console.error('Error parsing awards:', error);
          throw new Error('Invalid awards data format');
        }
      }

      console.log('Profile update - saving user with additional fields:', {
        userId: user._id,
        hasAbout: !!user.about,
        skillsCount: user.skills ? user.skills.length : 0,
        experienceCount: user.experience ? user.experience.length : 0,
        educationCount: user.education ? user.education.length : 0,
        awardsCount: user.awards ? user.awards.length : 0
      });

      console.log('About to save user to database...');
      try {
        await user.save();
        console.log('✅ User saved successfully to database!');
      } catch (saveError) {
        console.error('❌ Error saving user to database:', saveError);
        console.error('User data that failed to save:', {
          skills: user.skills,
          experience: user.experience,
          education: user.education,
          awards: user.awards
        });
        throw saveError;
      }

      res.json({
        message: "Profile updated successfully",
        user: {
          id: user._id,
          _id: user._id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          universityName: user.universityName,
          role: user.role,
          contactNumber: user.contactNumber,
          graduationYear: user.graduationYear,
          documentLink: user.documentLink,
          profileUrl: user.profileUrl,
          isVerified: user.isVerified,
          major: user.major,
          about: user.about,
          website: user.website,
          location: user.location,
          currentPosition: user.currentPosition,
          currentCompany: user.currentCompany,
          skills: user.skills,
          experience: user.experience,
          education: user.education,
          awards: user.awards,
          openToWork: user.openToWork,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      });
    } catch (err) {
      console.error(err);
      
      // Handle JWT errors specifically
      if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
        return res.status(401).json({ 
          message: "Authentication failed", 
          requiresLogin: true 
        });
      }
      
      res.status(500).json({ message: "Server error" });
    }
  }
);




// Get Current User 
router.get("/me", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ 
        message: "Authentication required", 
        requiresLogin: true 
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (jwtError) {
      return res.status(401).json({ 
        message: "Invalid or expired token", 
        requiresLogin: true 
      });
    }

    const user = await User.findById(decoded.id).select("-password");
    if (!user) {
      return res.status(404).json({ 
        message: "User not found", 
        requiresLogin: true 
      });
    }

    res.json(user);
  } catch (err) {
    console.error(err);
    res.status(401).json({ 
      message: "Authentication failed", 
      requiresLogin: true 
    });
  }
});

// Save wallet address for authenticated user
router.post('/set-wallet', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const { walletAddress } = req.body;
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress required' });

    user.walletAddress = walletAddress;
    await user.save();
    res.json({ success: true, walletAddress });
  } catch (err) {
    console.error('Set wallet error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: upload multiple documents (multipart field 'documents') and store their SHA-256 on-chain
router.post('/admin/upload-dataset', upload.array('documents', 20), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  const user = await User.findById(decoded.id);
  if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

  if (!req.files || req.files.length === 0) return res.status(400).json({ message: 'No files uploaded' });

  // preflight: limit number of files and approximate total size to avoid OOM/CPU spikes
  const MAX_FILES = 20;
  const MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50MB total
  if (req.files.length > MAX_FILES) return res.status(400).json({ message: `Too many files. Max ${MAX_FILES} allowed per request.` });
  let totalBytes = 0;
  for (const f of req.files) totalBytes += f.size || 0;
  if (totalBytes > MAX_TOTAL_BYTES) return res.status(400).json({ message: `Total upload size too large. Max ${MAX_TOTAL_BYTES} bytes allowed.` });

    const results = [];
    for (const file of req.files) {
      const fileBuffer = fs.readFileSync(file.path);
      const hashHex = '0x' + sha256Buffer(fileBuffer);
      try {
        // compute textHash via PDF text extraction or OCR (if available)
        let textHash = await computeTextHashForFile(file.path, file.originalname);

        const resp = await contractService.storeDocumentHash(hashHex);

        // Persist AdminDocument record for auditing and admin UI
        try {
          await AdminDocument.create({
            filename: file.filename,
            originalName: file.originalname,
            hash: hashHex,
            textHash: textHash,
            uploadedBy: user._id,
          });
        } catch (admErr) {
          console.warn('Failed to persist AdminDocument for', file.filename, admErr);
        }

        // contractService either returns tx-like object or local store result
        if (resp && resp.local) {
          results.push({ filename: file.filename, hash: hashHex, status: 'stored-local', info: resp });
        } else {
          results.push({ filename: file.filename, hash: hashHex, status: 'stored-onchain', tx: resp });
        }
      } catch (e) {
        console.error('Error storing hash for', file.filename, e && e.message ? e.message : e);
        results.push({ filename: file.filename, hash: hashHex, status: 'error', error: e && e.message ? e.message : String(e) });
      }
    }

    res.json({ results });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: upload CSV of past students with fields Name, Institute, Percentage
// CSV field names (header) may be: name,institute,percentage (case-insensitive)
// Simple ping route for admin to verify backend mount
router.get('/admin/ping', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ ok: false, message: 'Authentication required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ ok: false, message: 'Admin access required' });
    res.json({ ok: true, message: 'pong' });
  } catch (err) {
    console.error('Admin ping error', err);
    res.status(500).json({ ok: false, message: 'Server error' });
  }
});
router.post('/admin/upload-csv', upload.single('csvFile'), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    if (!req.file) return res.status(400).json({ message: 'CSV file is required (field: csvFile)' });

    const ext = path.extname(req.file.originalname).toLowerCase();
    let records = [];

    if (ext === '.xls' || ext === '.xlsx') {
      // Excel file: try to parse with 'xlsx' package if available
      let xlsx = null;
      try { xlsx = require('xlsx'); } catch (e) { xlsx = null; }
      if (!xlsx) {
        return res.status(500).json({ message: "Excel parsing requires the 'xlsx' package. Install it: npm install xlsx" });
      }
      try {
        const workbook = xlsx.readFile(req.file.path);
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        records = xlsx.utils.sheet_to_json(sheet, { defval: '' });
      } catch (e) {
        console.error('Failed to parse Excel file', e);
        return res.status(400).json({ message: 'Failed to parse Excel file' });
      }
    } else {
      const csvBuffer = fs.readFileSync(req.file.path);
      const csvText = csvBuffer.toString('utf8');

      // Try csv-parse if available
      let parse = null;
      try { parse = require('csv-parse/lib/sync'); } catch (e) { parse = null; }

      if (parse) {
        try {
          records = parse(csvText, { columns: true, skip_empty_lines: true });
        } catch (e) {
          console.warn('csv-parse failed, falling back to simple parse', e);
        }
      }

      if (!records || records.length === 0) {
        // simple fallback: split lines, expect header
        const lines = csvText.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
        if (lines.length <= 1) return res.status(400).json({ message: 'CSV has no data rows' });
        const headers = lines[0].split(',').map(h=>h.trim().toLowerCase());
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(',');
          const obj = {};
          headers.forEach((h, idx) => obj[h] = (cols[idx] || '').trim());
          records.push(obj);
        }
      }
    }

    const results = [];
    for (const r of records) {
      const name = (r.name || r.Name || r.NAME || r['student name'] || '').trim();
      const institute = (r.institute || r.Institute || r.college || r['college name'] || r['institute name'] || '').trim();
      const percentage = (r.percentage || r.Percentage || r.marks || r['percent'] || '').toString().trim();
      const department = (r.department || r.Department || r.DEPARTMENT || r.dept || r.Dept || r['department name'] || r.branch || r.Branch || r.major || r.Major || '').toString().trim();
      const graduationYear = (r.graduationYear || r.graduationyear || r.GraduationYear || r.GRADUATIONYEAR || r['graduation year'] || r['Graduation Year'] || r['passing year'] || r['Passing Year'] || r.passingYear || r.year || r.Year || '').toString().trim();
      if (!name || !institute || !percentage || !department || !graduationYear) {
        results.push({ row: r, status: 'skipped', reason: 'missing fields' });
        continue;
      }

      const normalizedHash = computeNormalizedRecordHash(name, institute, percentage, department, graduationYear);

      try {
        await AdminRecord.create({ name, institute, percentage, department, graduationYear, normalizedHash, uploadedBy: user._id });
      } catch (e) {
        console.warn('Failed to persist AdminRecord', e);
      }

      try {
        await ensureRecordHashStored(normalizedHash);
      } catch (e) {
        console.warn('Failed to store normalizedHash on chain/local', e);
      }

      results.push({ name, institute, percentage, department, graduationYear, normalizedHash, status: 'stored' });
    }

    res.json({ results });
  } catch (err) {
    console.error('Admin upload CSV error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Alumni: verify marksheet
// Accepts multipart file (marksheet image/pdf) under 'marksheet' OR JSON body with fields: name, institute, percentage, department, graduationYear
router.post('/verify-marksheet', upload.single('marksheet'), async (req, res) => {
  try {
    let name = req.body.name || '';
    let institute = req.body.institute || '';
    let percentage = req.body.percentage || '';
    let department = req.body.department || '';
    let graduationYear = req.body.graduationYear || '';
    let docGraduationYear = '';

    if (req.file) {
      const { fields: docFields } = await extractDocumentFields(req.file.path, req.file.originalname, null, false);
      docGraduationYear = docFields.graduationYear || '';
      if (!name) name = docFields.name;
      if (!institute) institute = docFields.institute;
      if (!percentage) percentage = docFields.percentage;
      if (!department) department = docFields.department;
      if (!graduationYear) graduationYear = docFields.graduationYear;
    }

    if (req.body.email) {
      const initialCheck = await verifyInitialSignupDetails(req.body.email, docGraduationYear, graduationYear);
      if (!initialCheck.ok) {
        return res.status(initialCheck.status).json({ verified: false, message: initialCheck.message });
      }
    }

    if (!name || !institute || !percentage || !department || !graduationYear) {
      return res.status(400).json({ message: 'Could not extract Name/Institute/Percentage/Department/Graduation Year. Provide fields or upload clearer marksheet.' });
    }

    const normalizedHash = computeNormalizedRecordHash(name, institute, percentage, department, graduationYear);

    // check contract store or AdminRecord
    let matchedRecord = null;
    let exists = await contractService.isDocumentHashStored(normalizedHash);
    if (!exists) {
      const rec = await AdminRecord.findOne({ normalizedHash });
      if (rec) {
        exists = true;
        matchedRecord = rec;
      }
    }

    let verificationMethod = exists ? 'exact_hash' : null;
    let confidenceScore = exists ? 1 : null;
    if (!exists) {
      // try fuzzy match on AdminRecord when exact hash or chain lookup fails
      try {
        const fuzzy = await fuzzyFindAdminRecord(name, institute, percentage, department, graduationYear, 0.78);
        if (fuzzy && fuzzy.record) {
          matchedRecord = fuzzy.record;
          exists = true;
          verificationMethod = 'levenshtein_similarity';
          confidenceScore = Number(fuzzy.score.toFixed(4));
          // attach score to payload
          try {
            await Notification.create({ type: 'marksheet_fuzzy_match', message: `Fuzzy match for ${name}`, payload: { name, institute, percentage, department, graduationYear, score: fuzzy.score, matchedId: matchedRecord._id } });
          } catch (nErr) { console.warn('Failed to create notification for fuzzy match', nErr); }
        }
      } catch (fErr) { console.warn('Fuzzy matching failed', fErr); }
    }

    if (!exists) {
      const failReason = 'Hashes did not match and Levenshtein similarity did not reach the verification threshold.';
      // create notification for admins
      try {
        await Notification.create({ type: 'marksheet_verify_failed', message: `Marksheet verify failed for ${name}`, payload: { name, institute, percentage, department, graduationYear, normalizedHash } });
      } catch (nErr) { console.warn('Failed to create notification for marksheet fail', nErr); }
      return res.status(404).json({ verified: false, verificationMethod: 'failed', reason: failReason, message: failReason });
    }

    const confidencePercentage = confidenceScore !== null ? Math.round(confidenceScore * 100) : null;
    const successReason = verificationMethod === 'levenshtein_similarity'
      ? `Verified via Levenshtein similarity with confidence score ${confidencePercentage}% (${confidenceScore}).`
      : 'Verified via exact 5-field hash match.';

    // match found -> optionally mint SBT if wallet provided
    const walletAddress = req.body.walletAddress || null;
    if (walletAddress) {
      try {
        const recordHash = (matchedRecord && matchedRecord.normalizedHash) || normalizedHash;
        if (matchedRecord) {
          await ensureRecordHashStored(recordHash);
        }
        const resp = await contractService.mintSBT(walletAddress, '', recordHash);
        // mark user as verified if exists
        const user = await User.findOne({ walletAddress });
        if (user) { user.isVerified = true; await user.save(); }
        await Notification.create({ type: 'marksheet_verified', message: `Marksheet verified for ${name}`, payload: { name, institute, percentage, department, graduationYear, walletAddress, resp } });
        return res.json({ verified: true, verificationMethod, confidenceScore, confidencePercentage, reason: successReason, message: successReason, resp });
      } catch (e) {
        console.error('Marksheet mint error', e);
        return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
      }
    }

    return res.json({ verified: true, verificationMethod, confidenceScore, confidencePercentage, reason: successReason, message: successReason });
  } catch (err) {
    console.error('Verify marksheet error', err);
    res.status(500).json({ message: 'Server error' });
  }
});


// Helper to notify Admins of a specific institution about verification activity
async function notifyInstitutionAdmins({ universityName, type, title, message, payload, eventKeyPrefix, io }) {
  try {
    const uniRegex = buildUniversityMatchRegex(universityName);
    const admins = uniRegex
      ? await User.find({ role: 'admin', universityName: uniRegex }).select('_id role universityName')
      : [];
    if (admins.length === 0) return [];
    return await createNotificationsForRecipients({
      recipients: admins,
      type,
      category: 'admin',
      title,
      message,
      universityName,
      eventKeyPrefix,
      payload,
      io,
    });
  } catch (err) {
    console.warn('notifyInstitutionAdmins failed:', err.message);
    return [];
  }
}

// List notifications (admin only). Supports query params: page, limit, unread=true
router.get('/notifications', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 25, 100);
    const skip = (page - 1) * limit;

    const filter = {
      recipient: requester._id,
      category: { $in: ['admin', 'campaign'] },
    };
    if (req.query.unread === 'true') filter.read = false;

    const [items, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing notifications', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Mark all notifications as read for authenticated user (optionally filtered by category)
router.put('/notifications/read-all', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester) return res.status(404).json({ message: 'User not found' });

    const filter = { recipient: requester._id, read: false };
    if (req.body && req.body.category && req.body.category !== 'all' && req.body.category !== 'unread') {
      filter.category = req.body.category === 'connections'
        ? 'connection'
        : req.body.category === 'jobs'
        ? 'job'
        : req.body.category;
    }

    const result = await Notification.updateMany(filter, { $set: { read: true } });
    res.json({ success: true, modifiedCount: result.modifiedCount || 0 });
  } catch (err) {
    console.error('Error marking all notifications read', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Mark notification as read (owner of notification or admin)
router.put('/notifications/:id/read', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester) return res.status(404).json({ message: 'User not found' });

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid id' });

    const note = await Notification.findById(id);
    if (!note) return res.status(404).json({ message: 'Notification not found' });

    const isOwner = note.recipient && String(note.recipient) === String(requester._id);
    if (!isOwner && requester.role !== 'admin') {
      return res.status(403).json({ message: 'Not authorized to update this notification' });
    }

    note.read = true;
    await note.save();
    res.json({ success: true, notification: formatNotificationForClient(note) });
  } catch (err) {
    console.error('Error marking notification read', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin-initiated verification/mint
// Accepts: { adminDocumentId } OR multipart upload with 'documentFile' and walletAddress in body
router.post('/admin/verify-user', upload.single('documentFile'), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const adminUser = await User.findById(decoded.id);
    if (!adminUser || adminUser.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

  const { adminDocumentId, walletAddress, docHash: providedDocHash } = req.body;

    let docHash = null;

    if (adminDocumentId) {
      if (!mongoose.Types.ObjectId.isValid(adminDocumentId)) return res.status(400).json({ message: 'Invalid adminDocumentId' });
      const adm = await require('../models/AdminDocument').findById(adminDocumentId);
      if (!adm) return res.status(404).json({ message: 'AdminDocument not found' });
      docHash = adm.hash;
    } else if (providedDocHash) {
      // docHash provided directly
      docHash = providedDocHash;
    } else if (req.file) {
      const fileBuffer = fs.readFileSync(req.file.path);
      docHash = '0x' + sha256Buffer(fileBuffer);
    } else {
      return res.status(400).json({ message: 'Either adminDocumentId or documentFile must be provided' });
    }

    // confirm the docHash exists in store
      let exists = await contractService.isDocumentHashStored(docHash);
      // if binary hash not stored, try textHash based lookup
      let matchedAdminDoc = null;
      if (!exists) {
        // try find admin document by textHash if providedDocHash looks like a text-derived hash length
        if (!!pdfParse) {
          // compute textHash from providedDocHash only if the incoming was a file -- handled elsewhere
        }
        // try find AdminDocument by hash or textHash
        matchedAdminDoc = await AdminDocument.findOne({ $or: [ { hash: docHash }, { textHash: docHash } ] }).lean();
        if (matchedAdminDoc) exists = true;
      }
      if (!exists) {
      await createNotificationsForRecipients({
        recipients: [adminUser],
        type: 'admin_verify_failed',
        category: 'admin',
        title: 'Verification Dataset Mismatch',
        message: `Document verification failed for wallet check (hash not in institutional store).`,
        universityName: adminUser.universityName,
        eventKeyPrefix: `adm_vfail_${docHash}_${Date.now()}`,
        payload: { adminId: adminUser._id, docHash },
        io: req.app.get('io'),
      });
      return res.status(404).json({ message: 'Document hash not stored' });
    }

    // need walletAddress to mint
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress is required to mint' });

    try {
      const resp = await contractService.mintSBT(walletAddress, '', docHash);

      // mark user verified if exists
      const user = await User.findOne({ walletAddress });
      if (user) {
        user.isVerified = true;
        await user.save();
      }

      // persist notification about admin-initiated verify
      await createNotificationsForRecipients({
        recipients: [adminUser],
        type: 'admin_verified',
        category: 'admin',
        title: 'User Verified',
        message: `Verified account for wallet ${walletAddress}.`,
        universityName: adminUser.universityName,
        eventKeyPrefix: `adm_ver_${docHash}_${walletAddress}`,
        payload: { adminId: adminUser._id, walletAddress, docHash, resp },
        io: req.app.get('io'),
      });

      res.json({ success: true, resp });
    } catch (e) {
      console.error('Admin verify/mint error', e);
      res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error('Admin verify route error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: list users (optionally filter by role) for role-specific dashboards
router.get('/admin/users', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const roleFilter = req.query.role;
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const filter = {};
    if (roleFilter) filter.role = roleFilter;

    const [items, total] = await Promise.all([
      User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing users for admin', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// List AdminDocuments (admin only) - helpful for UI to select existing dataset entries
router.get('/admin-documents', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      require('../models/AdminDocument').find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      require('../models/AdminDocument').countDocuments({}),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing admin documents', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Alumni: upload a single document to verify against on-chain hashes and mint SBT if matched
router.post('/verify-document', upload.single('documentFile'), async (req, res) => {
  try {
    // alumni provides their walletAddress in body
    const { walletAddress } = req.body;
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress is required' });

    if (!req.file) return res.status(400).json({ message: 'Document file is required' });

    const fileBuffer = fs.readFileSync(req.file.path);
    const hashHex = '0x' + sha256Buffer(fileBuffer);

    let exists = await contractService.isDocumentHashStored(hashHex);
    if (!exists) {
      const textHash = await computeTextHashForFile(req.file.path, req.file.originalname);
      if (textHash) {
        const adm = await AdminDocument.findOne({ textHash });
        if (adm) exists = true;
      }
    }
    if (!exists) {
      // notify institution admins when matched user exists or skip arbitrary noise
      try {
        const matchedWalletUser = await User.findOne({ walletAddress }).select('universityName');
        if (matchedWalletUser?.universityName) {
          await notifyInstitutionAdmins({
            universityName: matchedWalletUser.universityName,
            type: 'verification_attempt_failed',
            title: 'Verification Attempt Failed',
            message: `Document verification failed for wallet ${walletAddress}.`,
            payload: { walletAddress, docHash: hashHex },
            eventKeyPrefix: `ver_fail_${hashHex}_${Date.now()}`,
            io: req.app.get('io'),
          });
        }
      } catch (nErr) {
        console.warn('Failed to create failed verification notification', nErr);
      }
      return res.status(404).json({ verified: false, message: 'Document not found' });
    }

    // Mint SBT to walletAddress. tokenUri can be an IPFS URL if available.
    const tokenUri = '';
    try {
      const resp = await contractService.mintSBT(walletAddress, tokenUri, hashHex);

      // If local mode, resp will include local: true
      if (resp && resp.local) {
        const user = await User.findOne({ walletAddress });
        if (user) {
          user.isVerified = true;
          await user.save();
        }
        if (user?.universityName) {
          await notifyInstitutionAdmins({
            universityName: user.universityName,
            type: 'verification',
            title: 'Institutional Verification Completed',
            message: `${user.firstName} ${user.lastName} verified via document hash (local mint).`,
            payload: { walletAddress, tokenId: resp.tokenId, docHash: hashHex, userId: user._id },
            eventKeyPrefix: `ver_ok_${user._id}_${hashHex}`,
            io: req.app.get('io'),
          });
        }
        return res.json({ verified: true, mode: 'local', detail: resp });
      }

      // On-chain mode: resp likely contains transaction information
      const txHash = resp && (resp.transactionHash || resp.hash || resp.txHash) ? (resp.transactionHash || resp.hash || resp.txHash) : null;
      const userFound = await User.findOne({ walletAddress });
      if (userFound) {
        userFound.isVerified = true;
        await userFound.save();
        if (userFound.universityName) {
          await notifyInstitutionAdmins({
            universityName: userFound.universityName,
            type: 'verification',
            title: 'Institutional Verification Completed',
            message: `${userFound.firstName} ${userFound.lastName} verified on-chain.`,
            payload: { walletAddress, txHash, docHash: hashHex, userId: userFound._id },
            eventKeyPrefix: `ver_ok_${userFound._id}_${hashHex}`,
            io: req.app.get('io'),
          });
        }
      }

      res.json({ verified: true, mode: 'onchain', txHash, raw: resp });
    } catch (e) {
      console.error('Minting error', e && e.message ? e.message : e);
      res.status(500).json({ message: 'Minting failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Public (no auth) verification request endpoint
// Accepts multipart: documentFile (required), fields: email (required), walletAddress (optional)
router.post('/public/verify-request', upload.single('documentFile'), async (req, res) => {
  try {
    const { email } = req.body;
    const walletAddress = req.body.walletAddress || null;
    if (!email) return res.status(400).json({ message: 'email is required' });
    if (!req.file) return res.status(400).json({ message: 'documentFile is required' });

    const fileBuffer = fs.readFileSync(req.file.path);
    const hashHex = '0x' + sha256Buffer(fileBuffer);

    // Extract name/institute/percentage/department/graduationYear from uploaded file
    const { fields: docFields } = await extractDocumentFields(req.file.path, req.file.originalname, fileBuffer, false);

    const extName = req.body.name || docFields.name || '';
    const extInstitute = req.body.institute || docFields.institute || '';
    const extPercentage = req.body.percentage || docFields.percentage || '';
    const extDepartment = req.body.department || docFields.department || '';
    const extGraduationYear = req.body.graduationYear || docFields.graduationYear || '';

    const extractedPayload = {
      name: extName,
      institute: extInstitute,
      percentage: extPercentage,
      department: extDepartment,
      graduationYear: extGraduationYear,
    };

    // Initial check: email and graduationYear must match the user's registration/signup details
    const initialCheck = await verifyInitialSignupDetails(email, docFields.graduationYear, extGraduationYear);
    if (!initialCheck.ok) {
      return res.status(initialCheck.status).json({
        verified: false,
        verificationMethod: 'initial_check_failed',
        reason: initialCheck.message,
        message: initialCheck.message,
        extracted: extractedPayload,
      });
    }
    const registeredUser = initialCheck.user;

    // Step 1: 5-field hash verification against AdminRecord / chain store
    let matchedRecord = null;
    let normalizedHash = null;
    let verificationMethod = null;
    let confidenceScore = null;
    if (extName && extInstitute && extPercentage && extDepartment && extGraduationYear) {
      normalizedHash = computeNormalizedRecordHash(extName, extInstitute, extPercentage, extDepartment, extGraduationYear);
      const hashStored = await contractService.isDocumentHashStored(normalizedHash);
      const exactRecord = await AdminRecord.findOne({ normalizedHash }).lean();
      if (exactRecord || hashStored) {
        matchedRecord = exactRecord || { ...extractedPayload, normalizedHash };
        verificationMethod = 'exact_hash';
        confidenceScore = 1;
      }
    }

    // Step 2: Levenshtein similarity fallback across all 5 fields
    if (!matchedRecord && (extName || extInstitute || extPercentage || extDepartment || extGraduationYear)) {
      try {
        const fuzzy = await fuzzyFindAdminRecord(
          extName,
          extInstitute,
          extPercentage,
          extDepartment,
          extGraduationYear,
          0.78
        );
        if (fuzzy && fuzzy.record) {
          matchedRecord = fuzzy.record;
          verificationMethod = 'levenshtein_similarity';
          confidenceScore = Number(fuzzy.score.toFixed(4));
          await notifyInstitutionAdmins({
            universityName: registeredUser.universityName,
            type: 'marksheet_fuzzy_match',
            title: 'Fuzzy Verification Match',
            message: `Fuzzy verification match for ${extName || email} (${Math.round(fuzzy.score * 100)}%).`,
            payload: { email, ...extractedPayload, score: fuzzy.score, matchedId: matchedRecord._id },
            eventKeyPrefix: `fuzzy_${registeredUser._id}_${matchedRecord._id}`,
            io: req.app.get('io'),
          });
        }
      } catch (fErr) {
        console.warn('Fuzzy matching failed during public verify', fErr);
      }
    }

    // If hash or Levenshtein match found
    if (matchedRecord) {
      try {
        let resp = null;
        let mode = 'no-wallet';
        const recordHash = matchedRecord.normalizedHash || normalizedHash;
        if (walletAddress) {
          await ensureRecordHashStored(recordHash);
          resp = await contractService.mintSBT(walletAddress, '', recordHash);
          mode = resp && resp.local ? 'local' : 'onchain';
        }

        // update user record
        if (walletAddress) registeredUser.walletAddress = walletAddress;
        registeredUser.isVerified = true;
        registeredUser.documentHash = registeredUser.documentHash || recordHash;
        await registeredUser.save();

        // create institution admin notification (deduplicated)
        await notifyInstitutionAdmins({
          universityName: registeredUser.universityName,
          type: 'public_verified',
          title: 'Institutional Verification Succeeded',
          message: `${registeredUser.firstName} ${registeredUser.lastName} (${email}) completed verification (${verificationMethod}).`,
          payload: { email, walletAddress, verificationMethod, confidenceScore, userId: registeredUser._id },
          eventKeyPrefix: `pub_ver_${registeredUser._id}_${recordHash || hashHex}`,
          io: req.app.get('io'),
        });

        const confidencePercentage = confidenceScore !== null ? Math.round(confidenceScore * 100) : null;
        const reason = verificationMethod === 'levenshtein_similarity'
          ? `Verified via Levenshtein similarity with confidence score ${confidencePercentage}% (${confidenceScore}).`
          : 'Verified via exact 5-field hash match.';

        return res.json({
          verified: true,
          mode,
          verificationMethod,
          confidenceScore,
          confidencePercentage,
          reason,
          message: reason,
          resp,
          matchedRecord,
          extracted: extractedPayload,
        });
      } catch (e) {
        console.error('Public verify mint error (csv match)', e);
        return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
      }
    }

    // Fallback: existing document hash/textHash based flow
    let exists = await contractService.isDocumentHashStored(hashHex);
    if (!exists) {
      const textHash = await computeTextHashForFile(req.file.path, req.file.originalname);
      if (textHash) {
        const adm = await AdminDocument.findOne({ textHash });
        if (adm) exists = true;
      }
    }
    if (!exists) {
      const failReason = 'Hashes did not match and Levenshtein similarity did not reach the verification threshold. Document not found in admin dataset.';
      await notifyInstitutionAdmins({
        universityName: registeredUser.universityName,
        type: 'verification_attempt_failed_public',
        title: 'Verification Attempt Failed',
        message: `Marksheet verification failed for ${registeredUser.firstName} ${registeredUser.lastName} (${email}).`,
        payload: { email, walletAddress, docHash: hashHex, extracted: extractedPayload },
        eventKeyPrefix: `pub_vfail_${registeredUser._id}_${hashHex}`,
        io: req.app.get('io'),
      });
      return res.status(404).json({
        verified: false,
        verificationMethod: 'failed',
        reason: failReason,
        message: failReason,
        extracted: extractedPayload,
      });
    }

    // Document hash exists in admin store -> proceed to mint and mark user verified if present
    try {
      const resp = await contractService.mintSBT(walletAddress, '', hashHex);

      // update user record
      registeredUser.walletAddress = walletAddress;
      registeredUser.isVerified = true;
      registeredUser.documentHash = registeredUser.documentHash || hashHex;
      await registeredUser.save();

      await notifyInstitutionAdmins({
        universityName: registeredUser.universityName,
        type: 'public_verified',
        title: 'Institutional Verification Succeeded',
        message: `${registeredUser.firstName} ${registeredUser.lastName} (${email}) completed hash verification.`,
        payload: { email, walletAddress, docHash: hashHex, userId: registeredUser._id },
        eventKeyPrefix: `pub_ver_hash_${registeredUser._id}_${hashHex}`,
        io: req.app.get('io'),
      });

      const reason = 'Verified via exact document hash match.';
      return res.json({
        verified: true,
        mode: resp && resp.local ? 'local' : 'onchain',
        verificationMethod: 'document_hash',
        confidenceScore: 1,
        confidencePercentage: 100,
        reason,
        message: reason,
        resp,
        extracted: extractedPayload,
      });
    } catch (e) {
      console.error('Public verify mint error', e);
      return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error('Public verify route error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lightweight extraction endpoint: uploads a marksheet and returns extracted fields (no verification)
router.post('/extract-fields', upload.single('marksheet'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'marksheet is required' });

    const { extractedText, fields } = await extractDocumentFields(req.file.path, req.file.originalname, null, true);

    console.log('[extract-fields] uploaded file:', req.file.path, 'size:', req.file.size);
    const { name, institute, percentage, department, graduationYear } = fields;

    // If nothing could be extracted, provide helpful diagnostics
    if ((!extractedText || extractedText.trim().length === 0) || (!name && !institute && !percentage && !department && !graduationYear)) {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const diagnostics = {
        pdfParseAvailable: !!pdfParse,
        tesseractAvailable: !!tesseract,
        enableOcrEnv: process.env.ENABLE_OCR === 'true',
        fileExt: ext,
        fileSize: req.file.size,
      };
      return res.json({ extracted: { name, institute, percentage, department, graduationYear }, rawText: extractedText || '', diagnostic: diagnostics, message: 'No clear fields extracted. If you uploaded an image, enable OCR (ENABLE_OCR=true) and install tesseract.js, or upload a searchable PDF.' });
    }

    return res.json({ extracted: { name, institute, percentage, department, graduationYear }, rawText: extractedText.slice(0, 5000) });
  } catch (err) {
    console.error('extract-fields error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Debug route to list uploaded files
router.get("/debug-files", (req, res) => {
  try {
    const documentsDir = path.join(__dirname, '../uploads/documents');
    const profilesDir = path.join(__dirname, '../uploads/profiles');
    
    let result = {
      documentsDir: documentsDir,
      profilesDir: profilesDir,
      documentsExists: fs.existsSync(documentsDir),
      profilesExists: fs.existsSync(profilesDir),
      documents: [],
      profiles: []
    };
    
    if (fs.existsSync(documentsDir)) {
      result.documents = fs.readdirSync(documentsDir);
    }
    
    if (fs.existsSync(profilesDir)) {
      result.profiles = fs.readdirSync(profilesDir);
    }
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Serve uploaded files
router.get("/file/:filename", (req, res) => {
  try {
    const { filename } = req.params;
    
    console.log('Attempting to serve file:', filename);
    console.log('Current directory:', __dirname);
    
    // Check both documents and profiles directories
    const documentPath = path.join(__dirname, '../uploads/documents', filename);
    const profilePath = path.join(__dirname, '../uploads/profiles', filename);
    
    console.log('Checking document path:', documentPath);
    console.log('Checking profile path:', profilePath);
    
    let filePath = null;
    
    if (fs.existsSync(documentPath)) {
      filePath = documentPath;
      console.log('Found file in documents directory');
    } else if (fs.existsSync(profilePath)) {
      filePath = profilePath;
      console.log('Found file in profiles directory');
    }
    
    if (!filePath) {
      console.log('File not found in either directory');
      console.log('Available files in documents:');
      try {
        const documentsDir = path.join(__dirname, '../uploads/documents');
        if (fs.existsSync(documentsDir)) {
          const files = fs.readdirSync(documentsDir);
          console.log(files);
        } else {
          console.log('Documents directory does not exist');
        }
      } catch (e) {
        console.log('Error reading documents directory:', e.message);
      }
      
      return res.status(404).json({ message: "File not found" });
    }
    
    // Set appropriate headers based on file type
    const ext = path.extname(filename).toLowerCase();
    let contentType = 'application/octet-stream';
    
    switch (ext) {
      case '.pdf':
        contentType = 'application/pdf';
        break;
      case '.jpg':
      case '.jpeg':
        contentType = 'image/jpeg';
        break;
      case '.png':
        contentType = 'image/png';
        break;
      case '.doc':
        contentType = 'application/msword';
        break;
      case '.docx':
        contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        break;
    }
    
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    
    // Send the file
    res.sendFile(filePath);
    
  } catch (error) {
    console.error('Error serving file:', error);
    res.status(500).json({ message: "Error serving file" });
  }
});

// Serve Document Route - Alternative viewing method
router.get("/document/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    if (!user.documentLink) {
      return res.status(404).json({ message: "No document found" });
    }
    
    // Redirect to the Cloudinary URL
    res.redirect(user.documentLink);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Debug Route - Get current user's document info
router.get("/debug-document", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "No token provided" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    res.json({
      userId: user._id,
      documentLink: user.documentLink,
      profileUrl: user.profileUrl,
      hasDocument: !!user.documentLink,
      documentLinkLength: user.documentLink ? user.documentLink.length : 0
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Validate Document URL Route
router.get("/validate-document/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    if (!user.documentLink) {
      return res.status(404).json({ message: "No document found" });
    }
    
    // Test if the URL is accessible
    try {
      const response = await fetch(user.documentLink, { method: 'HEAD' });
      if (response.ok) {
        res.json({ 
          valid: true, 
          url: user.documentLink,
          contentType: response.headers.get('content-type')
        });
      } else {
        res.status(400).json({ 
          valid: false, 
          message: "Document URL is not accessible",
          status: response.status
        });
      }
    } catch (fetchError) {
      console.error("Error validating document URL:", fetchError);
      res.status(400).json({ 
        valid: false, 
        message: "Unable to validate document URL" 
      });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Get All Users (for network connections)
router.get("/", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const currentUser = await User.findById(decoded.id).populate('connections');
    if (!currentUser) return res.status(404).json({ message: "User not found" });

    // Get users who haven't received requests, sent incoming requests, or aren't connected
    const sentRequestUserIds = [];
    const allUsers = await User.find({}).select('connectionRequests');
    
    allUsers.forEach(user => {
      user.connectionRequests.forEach(req => {
        if (req.from.toString() === decoded.id && req.status === 'pending') {
          sentRequestUserIds.push(user._id.toString());
        }
      });
    });

    const receivedPendingUserIds = currentUser.connectionRequests
      .filter(req => req.status === 'pending' && req.from)
      .map(req => req.from.toString());
    const connectedUserIds = currentUser.connections.map(c => c._id.toString());
    const excludeIds = [...sentRequestUserIds, ...receivedPendingUserIds, ...connectedUserIds, decoded.id];
    
    // Role-based network visibility (Students/Alumni can connect with Employers & each other; Employers can connect with Students/Alumni)
    let roleFilter = {};
    if (currentUser.role === 'student') {
      roleFilter = { role: { $in: ['alumni', 'employer'] } };
    } else if (currentUser.role === 'alumni') {
      const uniRegex = buildUniversityMatchRegex(currentUser.universityName);
      roleFilter = { 
        $or: [
          { role: 'student' },
          { role: 'employer' },
          { role: 'alumni', universityName: uniRegex || currentUser.universityName }
        ]
      };
    } else if (currentUser.role === 'employer') {
      roleFilter = { role: { $in: ['student', 'alumni'] } };
    }
    
    const users = await User.find({ 
      _id: { $nin: excludeIds },
      ...roleFilter
    }).select("-password");
    
    // Add mutual connections count and connection timestamps
    const usersWithMutuals = await Promise.all(users.map(async (user) => {
      const mutualCount = await getMutualConnectionsCount(decoded.id, user._id);
      return {
        ...user.toObject(),
        mutualConnections: mutualCount
      };
    }));
    
    res.json(usersWithMutuals);
  } catch (err) {
    console.error(err);
    res.status(401).json({ 
      message: "Authentication failed", 
      requiresLogin: true 
    });
  }
});



// Get connection requests for current user (incoming)
router.get("/connection-requests", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id)
      .populate('connectionRequests.from', 'firstName lastName role major graduationYear universityName email profileUrl skills currentCompany currentPosition');
    
    if (!user) return res.status(404).json({ message: "User not found" });

    const pendingRequests = user.connectionRequests.filter(req => req.status === 'pending');
    res.json(pendingRequests);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});


// Get current user's connections list
// Get User Connections
router.get("/connections", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id)
      .populate({
        path: 'connections',
        select: 'firstName lastName role major graduationYear universityName email profileUrl skills currentCompany currentPosition createdAt'
      });
    
    if (!user) return res.status(404).json({ message: "User not found" });

    // Add connection timestamps and mutual connections
    const connectionsWithDetails = await Promise.all(user.connections.map(async (conn) => {
      const mutualCount = await getMutualConnectionsCount(decoded.id, conn._id);
      return {
        ...conn.toObject(),
        mutualConnections: mutualCount,
        connectedAt: conn.createdAt || new Date()
      };
    }));

    res.json({
      connections: connectionsWithDetails,
      connectionCount: user.connections.length,
      pendingCount: user.connectionRequests.filter(r => r.status === 'pending').length
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.post("/connection-request/:action", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { action } = req.params; // 'accept' or 'decline'
    const { requestId } = req.body;

    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ message: "User not found" });

    const request = user.connectionRequests.id(requestId);
    if (!request) return res.status(404).json({ message: "Request not found" });
    if (request.status !== 'pending') {
      return res.status(400).json({ message: `Connection request already ${request.status}` });
    }

    if (action === 'accept') {
      const fromUser = await User.findById(request.from);
      if (!fromUser) return res.status(404).json({ message: "Requester not found" });

      // Add to connections idempotently so messaging remains duplicate-free
      if (!user.connections.some((id) => String(id) === String(request.from))) {
        user.connections.push(request.from);
      }
      if (!fromUser.connections.some((id) => String(id) === String(decoded.id))) {
        fromUser.connections.push(decoded.id);
      }
      await fromUser.save();

      request.status = 'accepted';

      // Notify requester that their connection request was accepted (deduplicated)
      await createNotificationsForRecipients({
        recipients: [fromUser],
        type: 'connection_accepted',
        category: 'connection',
        title: 'Connection Request Accepted',
        message: `${user.firstName} ${user.lastName} accepted your connection request.`,
        eventKeyPrefix: `conn_acc_${request._id}`,
        payload: {
          fromUserId: user._id,
          requestId: request._id,
          avatar: `${(user.firstName || 'U')[0]}${(user.lastName || '')[0] || ''}`.toUpperCase(),
        },
        io: req.app.get('io'),
      });
    } else if (action === 'decline') {
      request.status = 'declined';
    } else {
      return res.status(400).json({ message: "Invalid action. Expected accept or decline." });
    }

    await user.save();

    // Clear unread connection request notification for this user once handled
    await Notification.updateMany(
      {
        recipient: user._id,
        category: 'connection',
        $or: [
          { 'payload.requestId': request._id },
          { 'payload.requestId': String(request._id) },
          { eventKey: `conn_req_${request._id}:${user._id}` },
        ],
      },
      { $set: { read: true } }
    );

    res.json({ message: `Connection request ${action}ed successfully` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});



// Small stats endpoint used by the dashboard (connections, pending requests, unread notifications)
router.get("/stats", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) return res.status(404).json({ message: "User not found" });

    res.json({
      profileViews: user.profileViews || 0,
      connectionCount: user.connections.length,
      pendingCount: user.connectionRequests.filter(r => r.status === 'pending').length
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});
// nav-counts: dynamic role-scoped counts for sidebar badges and notification subsections
router.get("/nav-counts", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).populate(
      'connectionRequests.from',
      'firstName lastName role major universityName currentCompany'
    );
    if (!user) return res.status(404).json({ message: "User not found" });

    // Ensure pending incoming connection requests have a corresponding unread Notification without duplicates
    const pendingReqs = user.connectionRequests.filter(r => r.status === 'pending' && r.from);
    for (const r of pendingReqs) {
      const from = r.from;
      const details =
        from.role === 'employer'
          ? `Employer${from.currentCompany ? ` - ${from.currentCompany}` : ''}`
          : from.role === 'alumni'
          ? `Alumni - ${from.major || from.universityName || 'Graduate'}`
          : `Student - ${from.major || from.universityName || 'Undergraduate'}`;
      await createNotificationsForRecipients({
        recipients: [user],
        type: 'connection',
        category: 'connection',
        title: 'New Connection Request',
        message: `${from.firstName} ${from.lastName} wants to connect with you.`,
        eventKeyPrefix: `conn_req_${r._id}`,
        payload: {
          requestId: r._id,
          fromUserId: from._id,
          details,
          avatar: `${(from.firstName || 'U')[0]}${(from.lastName || '')[0] || ''}`.toUpperCase(),
        },
      });
    }

    const allowedCategories =
      user.role === 'admin'
        ? ['admin', 'campaign']
        : ['connection', 'job', 'message', 'event', 'campaign', 'admin', 'post'];

    const [unreadByCatAgg, unreadMessageDocs] = await Promise.all([
      Notification.aggregate([
        {
          $match: {
            recipient: user._id,
            read: false,
            category: { $in: allowedCategories },
          },
        },
        { $group: { _id: '$category', count: { $sum: 1 } } },
      ]),
      Message.countDocuments({ recipient: user._id, isRead: false }),
    ]);

    const catMap = {};
    for (const row of unreadByCatAgg) {
      catMap[row._id] = row.count;
    }

    const unreadConnections = catMap.connection || 0;
    const unreadJobs = catMap.job || 0;
    const unreadEvents = catMap.event || 0;
    const unreadCampaigns = catMap.campaign || 0;
    const unreadAdmin = catMap.admin || 0;
    const unreadPost = catMap.post || 0;
    const unreadMessages = Math.max(catMap.message || 0, unreadMessageDocs || 0);

    const unreadNotifications =
      user.role === 'admin'
        ? unreadAdmin + unreadCampaigns
        : unreadConnections + unreadJobs + (catMap.message || 0) + unreadEvents + unreadCampaigns + unreadAdmin + unreadPost;

    res.json({
      connections: user.connections.length,
      pendingRequests: pendingReqs.length,
      unreadMessages,
      unreadNotifications,
      unreadConnections,
      unreadJobs,
      availableJobs: unreadJobs,
      unreadEvents,
      upcomingEvents: unreadEvents,
      unreadCampaigns,
      unreadAdmin,
      subsectionCounts: {
        all: unreadNotifications,
        unread: unreadNotifications,
        connections: unreadConnections,
        jobs: unreadJobs,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});



// Send Connection Request
router.post("/connect", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { targetUserId } = req.body || {};
    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ message: "Valid targetUserId is required" });
    }
    if (String(targetUserId) === String(decoded.id)) {
      return res.status(400).json({ message: "Cannot send a connection request to yourself" });
    }

    const [currentUser, targetUser] = await Promise.all([
      User.findById(decoded.id),
      User.findById(targetUserId),
    ]);
    if (!currentUser || !targetUser) {
      return res.status(404).json({ message: "User not found" });
    }
    if (targetUser.role === 'admin' || currentUser.role === 'admin') {
      return res.status(403).json({ message: "Admin accounts do not participate in user connections" });
    }
    if (currentUser.role === 'employer' && !['student', 'alumni'].includes(targetUser.role)) {
      return res.status(403).json({ message: "Employers can send connection requests to Students and Alumni" });
    }
    if (targetUser.role === 'alumni' && !targetUser.isVerified && currentUser.role !== 'employer') {
      return res.status(403).json({ message: "This alumni user is not verified yet" });
    }

    const alreadyConnected =
      currentUser.connections.some((id) => String(id) === String(targetUserId)) ||
      targetUser.connections.some((id) => String(id) === String(decoded.id));
    if (alreadyConnected) {
      return res.status(400).json({ message: "Already connected with this user" });
    }

    const existingPendingOutgoing = targetUser.connectionRequests.find(
      (r) => String(r.from) === String(decoded.id) && r.status === 'pending'
    );
    if (existingPendingOutgoing) {
      return res.status(400).json({ message: "Connection request already sent" });
    }

    const existingPendingIncoming = currentUser.connectionRequests.find(
      (r) => String(r.from) === String(targetUserId) && r.status === 'pending'
    );
    if (existingPendingIncoming) {
      return res.status(400).json({ message: "This user has already sent you a connection request" });
    }

    // Add connection request cleanly and emit persistent deduplicated Notification
    targetUser.connectionRequests.push({ from: decoded.id, status: 'pending', createdAt: new Date() });
    await targetUser.save();
    const savedReq = targetUser.connectionRequests[targetUser.connectionRequests.length - 1];

    const roleSubtitle =
      currentUser.role === 'employer'
        ? `Employer${currentUser.currentCompany ? ` - ${currentUser.currentCompany}` : ''}`
        : currentUser.role === 'alumni'
        ? `Alumni - ${currentUser.major || 'Graduate'}`
        : `Student - ${currentUser.major || 'Undergraduate'}`;

    await createNotificationsForRecipients({
      recipients: [targetUser],
      type: 'connection',
      category: 'connection',
      title: 'New Connection Request',
      message: `${currentUser.firstName} ${currentUser.lastName} wants to connect with you.`,
      eventKeyPrefix: `conn_req_${savedReq._id}`,
      payload: {
        requestId: savedReq._id,
        fromUserId: currentUser._id,
        senderRole: currentUser.role,
        details: roleSubtitle,
        avatar: `${(currentUser.firstName || 'U')[0]}${(currentUser.lastName || '')[0] || ''}`.toUpperCase(),
      },
      io: req.app.get('io'),
    });

    res.json({ message: "Connection request sent successfully", status: "pending_sent" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});
// Save wallet address for authenticated user
router.post('/set-wallet', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const { walletAddress } = req.body;
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress required' });

    user.walletAddress = walletAddress;
    await user.save();
    res.json({ success: true, walletAddress });
  } catch (err) {
    console.error('Set wallet error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: upload multiple documents (multipart field 'documents') and store their SHA-256 on-chain
router.post('/admin/upload-dataset', upload.array('documents', 20), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  const user = await User.findById(decoded.id);
  if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

  if (!req.files || req.files.length === 0) return res.status(400).json({ message: 'No files uploaded' });

  // preflight: limit number of files and approximate total size to avoid OOM/CPU spikes
  const MAX_FILES = 20;
  const MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50MB total
  if (req.files.length > MAX_FILES) return res.status(400).json({ message: `Too many files. Max ${MAX_FILES} allowed per request.` });
  let totalBytes = 0;
  for (const f of req.files) totalBytes += f.size || 0;
  if (totalBytes > MAX_TOTAL_BYTES) return res.status(400).json({ message: `Total upload size too large. Max ${MAX_TOTAL_BYTES} bytes allowed.` });

    const results = [];
    for (const file of req.files) {
      const fileBuffer = fs.readFileSync(file.path);
      const hashHex = '0x' + sha256Buffer(fileBuffer);
      try {
        // compute textHash via PDF text extraction or OCR (if available)
        let textHash = await computeTextHashForFile(file.path, file.originalname);

        const resp = await contractService.storeDocumentHash(hashHex);

        // Persist AdminDocument record for auditing and admin UI
        try {
          await AdminDocument.create({
            filename: file.filename,
            originalName: file.originalname,
            hash: hashHex,
            textHash: textHash,
            uploadedBy: user._id,
          });
        } catch (admErr) {
          console.warn('Failed to persist AdminDocument for', file.filename, admErr);
        }

        // contractService either returns tx-like object or local store result
        if (resp && resp.local) {
          results.push({ filename: file.filename, hash: hashHex, status: 'stored-local', info: resp });
        } else {
          results.push({ filename: file.filename, hash: hashHex, status: 'stored-onchain', tx: resp });
        }
      } catch (e) {
        console.error('Error storing hash for', file.filename, e && e.message ? e.message : e);
        results.push({ filename: file.filename, hash: hashHex, status: 'error', error: e && e.message ? e.message : String(e) });
      }
    }

    res.json({ results });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: upload CSV of past students with fields Name, Institute, Percentage
// CSV field names (header) may be: name,institute,percentage (case-insensitive)
// Simple ping route for admin to verify backend mount
router.get('/admin/ping', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ ok: false, message: 'Authentication required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ ok: false, message: 'Admin access required' });
    res.json({ ok: true, message: 'pong' });
  } catch (err) {
    console.error('Admin ping error', err);
    res.status(500).json({ ok: false, message: 'Server error' });
  }
});
router.post('/admin/upload-csv', upload.single('csvFile'), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    if (!req.file) return res.status(400).json({ message: 'CSV file is required (field: csvFile)' });

    const ext = path.extname(req.file.originalname).toLowerCase();
    let records = [];

    if (ext === '.xls' || ext === '.xlsx') {
      // Excel file: try to parse with 'xlsx' package if available
      let xlsx = null;
      try { xlsx = require('xlsx'); } catch (e) { xlsx = null; }
      if (!xlsx) {
        return res.status(500).json({ message: "Excel parsing requires the 'xlsx' package. Install it: npm install xlsx" });
      }
      try {
        const workbook = xlsx.readFile(req.file.path);
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        records = xlsx.utils.sheet_to_json(sheet, { defval: '' });
      } catch (e) {
        console.error('Failed to parse Excel file', e);
        return res.status(400).json({ message: 'Failed to parse Excel file' });
      }
    } else {
      const csvBuffer = fs.readFileSync(req.file.path);
      const csvText = csvBuffer.toString('utf8');

      // Try csv-parse if available
      let parse = null;
      try { parse = require('csv-parse/lib/sync'); } catch (e) { parse = null; }

      if (parse) {
        try {
          records = parse(csvText, { columns: true, skip_empty_lines: true });
        } catch (e) {
          console.warn('csv-parse failed, falling back to simple parse', e);
        }
      }

      if (!records || records.length === 0) {
        // simple fallback: split lines, expect header
        const lines = csvText.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
        if (lines.length <= 1) return res.status(400).json({ message: 'CSV has no data rows' });
        const headers = lines[0].split(',').map(h=>h.trim().toLowerCase());
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(',');
          const obj = {};
          headers.forEach((h, idx) => obj[h] = (cols[idx] || '').trim());
          records.push(obj);
        }
      }
    }

    const results = [];
    for (const r of records) {
      const name = (r.name || r.Name || r.NAME || r['student name'] || '').trim();
      const institute = (r.institute || r.Institute || r.college || r['college name'] || r['institute name'] || '').trim();
      const percentage = (r.percentage || r.Percentage || r.marks || r['percent'] || '').toString().trim();
      const department = (r.department || r.Department || r.DEPARTMENT || r.dept || r.Dept || r['department name'] || r.branch || r.Branch || r.major || r.Major || '').toString().trim();
      const graduationYear = (r.graduationYear || r.graduationyear || r.GraduationYear || r.GRADUATIONYEAR || r['graduation year'] || r['Graduation Year'] || r['passing year'] || r['Passing Year'] || r.passingYear || r.year || r.Year || '').toString().trim();
      if (!name || !institute || !percentage || !department || !graduationYear) {
        results.push({ row: r, status: 'skipped', reason: 'missing fields' });
        continue;
      }

      const normalizedHash = computeNormalizedRecordHash(name, institute, percentage, department, graduationYear);

      try {
        await AdminRecord.create({ name, institute, percentage, department, graduationYear, normalizedHash, uploadedBy: user._id });
      } catch (e) {
        console.warn('Failed to persist AdminRecord', e);
      }

      try {
        await ensureRecordHashStored(normalizedHash);
      } catch (e) {
        console.warn('Failed to store normalizedHash on chain/local', e);
      }

      results.push({ name, institute, percentage, department, graduationYear, normalizedHash, status: 'stored' });
    }

    res.json({ results });
  } catch (err) {
    console.error('Admin upload CSV error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Alumni: verify marksheet
// Accepts multipart file (marksheet image/pdf) under 'marksheet' OR JSON body with fields: name, institute, percentage, department, graduationYear
router.post('/verify-marksheet', upload.single('marksheet'), async (req, res) => {
  try {
    let name = req.body.name || '';
    let institute = req.body.institute || '';
    let percentage = req.body.percentage || '';
    let department = req.body.department || '';
    let graduationYear = req.body.graduationYear || '';
    let docGraduationYear = '';

    if (req.file) {
      const { fields: docFields } = await extractDocumentFields(req.file.path, req.file.originalname, null, false);
      docGraduationYear = docFields.graduationYear || '';
      if (!name) name = docFields.name;
      if (!institute) institute = docFields.institute;
      if (!percentage) percentage = docFields.percentage;
      if (!department) department = docFields.department;
      if (!graduationYear) graduationYear = docFields.graduationYear;
    }

    if (req.body.email) {
      const initialCheck = await verifyInitialSignupDetails(req.body.email, docGraduationYear, graduationYear);
      if (!initialCheck.ok) {
        return res.status(initialCheck.status).json({ verified: false, message: initialCheck.message });
      }
    }

    if (!name || !institute || !percentage || !department || !graduationYear) {
      return res.status(400).json({ message: 'Could not extract Name/Institute/Percentage/Department/Graduation Year. Provide fields or upload clearer marksheet.' });
    }

    const normalizedHash = computeNormalizedRecordHash(name, institute, percentage, department, graduationYear);

    // check contract store or AdminRecord
    let matchedRecord = null;
    let exists = await contractService.isDocumentHashStored(normalizedHash);
    if (!exists) {
      const rec = await AdminRecord.findOne({ normalizedHash });
      if (rec) {
        exists = true;
        matchedRecord = rec;
      }
    }

    let verificationMethod = exists ? 'exact_hash' : null;
    let confidenceScore = exists ? 1 : null;
    if (!exists) {
      // try fuzzy match on AdminRecord when exact hash or chain lookup fails
      try {
        const fuzzy = await fuzzyFindAdminRecord(name, institute, percentage, department, graduationYear, 0.78);
        if (fuzzy && fuzzy.record) {
          matchedRecord = fuzzy.record;
          exists = true;
          verificationMethod = 'levenshtein_similarity';
          confidenceScore = Number(fuzzy.score.toFixed(4));
          // attach score to payload
          try {
            await Notification.create({ type: 'marksheet_fuzzy_match', message: `Fuzzy match for ${name}`, payload: { name, institute, percentage, department, graduationYear, score: fuzzy.score, matchedId: matchedRecord._id } });
          } catch (nErr) { console.warn('Failed to create notification for fuzzy match', nErr); }
        }
      } catch (fErr) { console.warn('Fuzzy matching failed', fErr); }
    }

    if (!exists) {
      const failReason = 'Hashes did not match and Levenshtein similarity did not reach the verification threshold.';
      // create notification for admins
      try {
        await Notification.create({ type: 'marksheet_verify_failed', message: `Marksheet verify failed for ${name}`, payload: { name, institute, percentage, department, graduationYear, normalizedHash } });
      } catch (nErr) { console.warn('Failed to create notification for marksheet fail', nErr); }
      return res.status(404).json({ verified: false, verificationMethod: 'failed', reason: failReason, message: failReason });
    }

    const confidencePercentage = confidenceScore !== null ? Math.round(confidenceScore * 100) : null;
    const successReason = verificationMethod === 'levenshtein_similarity'
      ? `Verified via Levenshtein similarity with confidence score ${confidencePercentage}% (${confidenceScore}).`
      : 'Verified via exact 5-field hash match.';

    // match found -> optionally mint SBT if wallet provided
    const walletAddress = req.body.walletAddress || null;
    if (walletAddress) {
      try {
        const recordHash = (matchedRecord && matchedRecord.normalizedHash) || normalizedHash;
        if (matchedRecord) {
          await ensureRecordHashStored(recordHash);
        }
        const resp = await contractService.mintSBT(walletAddress, '', recordHash);
        // mark user as verified if exists
        const user = await User.findOne({ walletAddress });
        if (user) { user.isVerified = true; await user.save(); }
        await Notification.create({ type: 'marksheet_verified', message: `Marksheet verified for ${name}`, payload: { name, institute, percentage, department, graduationYear, walletAddress, resp } });
        return res.json({ verified: true, verificationMethod, confidenceScore, confidencePercentage, reason: successReason, message: successReason, resp });
      } catch (e) {
        console.error('Marksheet mint error', e);
        return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
      }
    }

    return res.json({ verified: true, verificationMethod, confidenceScore, confidencePercentage, reason: successReason, message: successReason });
  } catch (err) {
    console.error('Verify marksheet error', err);
    res.status(500).json({ message: 'Server error' });
  }
});


// Get All Dynamic Role-Specific Notifications for Logged-in User (zero hardcoded data)
router.get("/notificationnetwork", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).populate(
      'connectionRequests.from',
      'firstName lastName role major graduationYear currentCompany universityName'
    );
    if (!user) return res.status(404).json({ message: "User not found" });

    // Backfill any pending connection requests not yet stored in Notification (deduplicated via eventKey)
    const pendingReqs = user.connectionRequests.filter(r => r.status === 'pending' && r.from);
    for (const r of pendingReqs) {
      const from = r.from;
      const details =
        from.role === 'employer'
          ? `Employer${from.currentCompany ? ` - ${from.currentCompany}` : ''}`
          : from.role === 'alumni'
          ? `Alumni - ${from.major || from.universityName || 'Graduate'}`
          : `Student - ${from.major || from.universityName || 'Undergraduate'}`;
      await createNotificationsForRecipients({
        recipients: [user],
        type: 'connection',
        category: 'connection',
        title: 'New Connection Request',
        message: `${from.firstName} ${from.lastName} wants to connect with you.`,
        eventKeyPrefix: `conn_req_${r._id}`,
        payload: {
          requestId: r._id,
          fromUserId: from._id,
          details,
          avatar: `${(from.firstName || 'U')[0]}${(from.lastName || '')[0] || ''}`.toUpperCase(),
        },
      });
    }

    const query = { recipient: user._id };
    if (user.role === 'admin') {
      query.category = { $in: ['admin', 'campaign'] };
    }

    const rawNotifications = await Notification.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const notifications = rawNotifications.map(formatNotificationForClient);
    const unreadCount = notifications.filter(n => !n.isRead).length;
    const unreadConnections = notifications.filter(n => !n.isRead && n.type === 'connection').length;
    const unreadJobs = notifications.filter(n => !n.isRead && n.type === 'job').length;

    res.json({
      notifications,
      unreadCount,
      subsectionCounts: {
        all: unreadCount,
        unread: unreadCount,
        connections: unreadConnections,
        jobs: unreadJobs,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});


router.get("/profile/:id", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { id } = req.params;
    
    const user = await User.findById(id).select("-password");
    if (!user) return res.status(404).json({ message: "User not found" });

    // Increment profile views
    await User.findByIdAndUpdate(id, { $inc: { profileViews: 1 } });
    
    // Get mutual connections
    const mutualCount = await getMutualConnectionsCount(decoded.id, id);
    
    res.json({
      ...user.toObject(),
      mutualConnections: mutualCount
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

router.post("/message", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { recipientId, message } = req.body;
    
    // For now, just return success - full messaging system would need separate Message model
    res.json({ message: "Message sent successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Helper function to calculate mutual connections
async function getMutualConnectionsCount(user1Id, user2Id) {
  try {
    const user1 = await User.findById(user1Id).select('connections');
    const user2 = await User.findById(user2Id).select('connections');
    
    if (!user1 || !user2) return 0;
    
    const user1Connections = user1.connections.map(id => id.toString());
    const user2Connections = user2.connections.map(id => id.toString());
    
    const mutuals = user1Connections.filter(id => user2Connections.includes(id));
    return mutuals.length;
  } catch (error) {
    return 0;
  }
}

// List notifications (admin only). Supports query params: page, limit, unread=true
router.get('/notifications', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 25, 100);
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.query.unread === 'true') filter.read = false;

    const [items, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing notifications', err);
    res.status(500).json({ message: 'Server error' });
  }
});


// Mark notification as read
router.put('/notifications/:id/read', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid id' });

    const note = await Notification.findById(id);
    if (!note) return res.status(404).json({ message: 'Notification not found' });

    note.read = true;
    await note.save();
    res.json({ success: true, notification: note });
  } catch (err) {
    console.error('Error marking notification read', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin-initiated verification/mint
// Accepts: { adminDocumentId } OR multipart upload with 'documentFile' and walletAddress in body
router.post('/admin/verify-user', upload.single('documentFile'), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const adminUser = await User.findById(decoded.id);
    if (!adminUser || adminUser.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

  const { adminDocumentId, walletAddress, docHash: providedDocHash } = req.body;

    let docHash = null;

    if (adminDocumentId) {
      if (!mongoose.Types.ObjectId.isValid(adminDocumentId)) return res.status(400).json({ message: 'Invalid adminDocumentId' });
      const adm = await require('../models/AdminDocument').findById(adminDocumentId);
      if (!adm) return res.status(404).json({ message: 'AdminDocument not found' });
      docHash = adm.hash;
    } else if (providedDocHash) {
      // docHash provided directly
      docHash = providedDocHash;
    } else if (req.file) {
      const fileBuffer = fs.readFileSync(req.file.path);
      docHash = '0x' + sha256Buffer(fileBuffer);
    } else {
      return res.status(400).json({ message: 'Either adminDocumentId or documentFile must be provided' });
    }

    // confirm the docHash exists in store
      let exists = await contractService.isDocumentHashStored(docHash);
      // if binary hash not stored, try textHash based lookup
      let matchedAdminDoc = null;
      if (!exists) {
        // try find admin document by textHash if providedDocHash looks like a text-derived hash length
        if (!!pdfParse) {
          // compute textHash from providedDocHash only if the incoming was a file -- handled elsewhere
        }
        // try find AdminDocument by hash or textHash
        matchedAdminDoc = await AdminDocument.findOne({ $or: [ { hash: docHash }, { textHash: docHash } ] }).lean();
        if (matchedAdminDoc) exists = true;
      }
      if (!exists) {
      await createNotificationsForRecipients({
        recipients: [adminUser],
        type: 'admin_verify_failed',
        category: 'admin',
        title: 'Verification Dataset Mismatch',
        message: `Document verification failed for wallet check (hash not in institutional store).`,
        universityName: adminUser.universityName,
        eventKeyPrefix: `adm_vfail_${docHash}_${Date.now()}`,
        payload: { adminId: adminUser._id, docHash },
        io: req.app.get('io'),
      });
      return res.status(404).json({ message: 'Document hash not stored' });
    }

    // need walletAddress to mint
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress is required to mint' });

    try {
      const resp = await contractService.mintSBT(walletAddress, '', docHash);

      // mark user verified if exists
      const user = await User.findOne({ walletAddress });
      if (user) {
        user.isVerified = true;
        await user.save();
      }

      // persist notification about admin-initiated verify
      await createNotificationsForRecipients({
        recipients: [adminUser],
        type: 'admin_verified',
        category: 'admin',
        title: 'User Verified',
        message: `Verified account for wallet ${walletAddress}.`,
        universityName: adminUser.universityName,
        eventKeyPrefix: `adm_ver_${docHash}_${walletAddress}`,
        payload: { adminId: adminUser._id, walletAddress, docHash, resp },
        io: req.app.get('io'),
      });

      res.json({ success: true, resp });
    } catch (e) {
      console.error('Admin verify/mint error', e);
      res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error('Admin verify route error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: list users (optionally filter by role) for role-specific dashboards
router.get('/admin/users', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const roleFilter = req.query.role;
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const filter = {};
    if (roleFilter) filter.role = roleFilter;

    const [items, total] = await Promise.all([
      User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing users for admin', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// List AdminDocuments (admin only) - helpful for UI to select existing dataset entries
router.get('/admin-documents', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      require('../models/AdminDocument').find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      require('../models/AdminDocument').countDocuments({}),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing admin documents', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Alumni: upload a single document to verify against on-chain hashes and mint SBT if matched
router.post('/verify-document', upload.single('documentFile'), async (req, res) => {
  try {
    // alumni provides their walletAddress in body
    const { walletAddress } = req.body;
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress is required' });

    if (!req.file) return res.status(400).json({ message: 'Document file is required' });

    const fileBuffer = fs.readFileSync(req.file.path);
    const hashHex = '0x' + sha256Buffer(fileBuffer);

    let exists = await contractService.isDocumentHashStored(hashHex);
    if (!exists) {
      const textHash = await computeTextHashForFile(req.file.path, req.file.originalname);
      if (textHash) {
        const adm = await AdminDocument.findOne({ textHash });
        if (adm) exists = true;
      }
    }
    if (!exists) {
      // notify institution admins when matched user exists or skip arbitrary noise
      try {
        const matchedWalletUser = await User.findOne({ walletAddress }).select('universityName');
        if (matchedWalletUser?.universityName) {
          await notifyInstitutionAdmins({
            universityName: matchedWalletUser.universityName,
            type: 'verification_attempt_failed',
            title: 'Verification Attempt Failed',
            message: `Document verification failed for wallet ${walletAddress}.`,
            payload: { walletAddress, docHash: hashHex },
            eventKeyPrefix: `ver_fail_${hashHex}_${Date.now()}`,
            io: req.app.get('io'),
          });
        }
      } catch (nErr) {
        console.warn('Failed to create failed verification notification', nErr);
      }
      return res.status(404).json({ verified: false, message: 'Document not found' });
    }

    // Mint SBT to walletAddress. tokenUri can be an IPFS URL if available.
    const tokenUri = '';
    try {
      const resp = await contractService.mintSBT(walletAddress, tokenUri, hashHex);

      // If local mode, resp will include local: true
      if (resp && resp.local) {
        const user = await User.findOne({ walletAddress });
        if (user) {
          user.isVerified = true;
          await user.save();
        }
        if (user?.universityName) {
          await notifyInstitutionAdmins({
            universityName: user.universityName,
            type: 'verification',
            title: 'Institutional Verification Completed',
            message: `${user.firstName} ${user.lastName} verified via document hash (local mint).`,
            payload: { walletAddress, tokenId: resp.tokenId, docHash: hashHex, userId: user._id },
            eventKeyPrefix: `ver_ok_${user._id}_${hashHex}`,
            io: req.app.get('io'),
          });
        }
        return res.json({ verified: true, mode: 'local', detail: resp });
      }

      // On-chain mode: resp likely contains transaction information
      const txHash = resp && (resp.transactionHash || resp.hash || resp.txHash) ? (resp.transactionHash || resp.hash || resp.txHash) : null;
      const userFound = await User.findOne({ walletAddress });
      if (userFound) {
        userFound.isVerified = true;
        await userFound.save();
        if (userFound.universityName) {
          await notifyInstitutionAdmins({
            universityName: userFound.universityName,
            type: 'verification',
            title: 'Institutional Verification Completed',
            message: `${userFound.firstName} ${userFound.lastName} verified on-chain.`,
            payload: { walletAddress, txHash, docHash: hashHex, userId: userFound._id },
            eventKeyPrefix: `ver_ok_${userFound._id}_${hashHex}`,
            io: req.app.get('io'),
          });
        }
      }

      res.json({ verified: true, mode: 'onchain', txHash, raw: resp });
    } catch (e) {
      console.error('Minting error', e && e.message ? e.message : e);
      res.status(500).json({ message: 'Minting failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Public (no auth) verification request endpoint
// Accepts multipart: documentFile (required), fields: email (required), walletAddress (optional)
router.post('/public/verify-request', upload.single('documentFile'), async (req, res) => {
  try {
    const { email } = req.body;
    const walletAddress = req.body.walletAddress || null;
    if (!email) return res.status(400).json({ message: 'email is required' });
    if (!req.file) return res.status(400).json({ message: 'documentFile is required' });

    const fileBuffer = fs.readFileSync(req.file.path);
    const hashHex = '0x' + sha256Buffer(fileBuffer);

    // Extract name/institute/percentage/department/graduationYear from uploaded file
    const { fields: docFields } = await extractDocumentFields(req.file.path, req.file.originalname, fileBuffer, false);

    const extName = req.body.name || docFields.name || '';
    const extInstitute = req.body.institute || docFields.institute || '';
    const extPercentage = req.body.percentage || docFields.percentage || '';
    const extDepartment = req.body.department || docFields.department || '';
    const extGraduationYear = req.body.graduationYear || docFields.graduationYear || '';

    const extractedPayload = {
      name: extName,
      institute: extInstitute,
      percentage: extPercentage,
      department: extDepartment,
      graduationYear: extGraduationYear,
    };

    // Initial check: email and graduationYear must match the user's registration/signup details
    const initialCheck = await verifyInitialSignupDetails(email, docFields.graduationYear, extGraduationYear);
    if (!initialCheck.ok) {
      return res.status(initialCheck.status).json({
        verified: false,
        verificationMethod: 'initial_check_failed',
        reason: initialCheck.message,
        message: initialCheck.message,
        extracted: extractedPayload,
      });
    }
    const registeredUser = initialCheck.user;

    // Step 1: 5-field hash verification against AdminRecord / chain store
    let matchedRecord = null;
    let normalizedHash = null;
    let verificationMethod = null;
    let confidenceScore = null;
    if (extName && extInstitute && extPercentage && extDepartment && extGraduationYear) {
      normalizedHash = computeNormalizedRecordHash(extName, extInstitute, extPercentage, extDepartment, extGraduationYear);
      const hashStored = await contractService.isDocumentHashStored(normalizedHash);
      const exactRecord = await AdminRecord.findOne({ normalizedHash }).lean();
      if (exactRecord || hashStored) {
        matchedRecord = exactRecord || { ...extractedPayload, normalizedHash };
        verificationMethod = 'exact_hash';
        confidenceScore = 1;
      }
    }

    // Step 2: Levenshtein similarity fallback across all 5 fields
    if (!matchedRecord && (extName || extInstitute || extPercentage || extDepartment || extGraduationYear)) {
      try {
        const fuzzy = await fuzzyFindAdminRecord(
          extName,
          extInstitute,
          extPercentage,
          extDepartment,
          extGraduationYear,
          0.78
        );
        if (fuzzy && fuzzy.record) {
          matchedRecord = fuzzy.record;
          verificationMethod = 'levenshtein_similarity';
          confidenceScore = Number(fuzzy.score.toFixed(4));
          await notifyInstitutionAdmins({
            universityName: registeredUser.universityName,
            type: 'marksheet_fuzzy_match',
            title: 'Fuzzy Verification Match',
            message: `Fuzzy verification match for ${extName || email} (${Math.round(fuzzy.score * 100)}%).`,
            payload: { email, ...extractedPayload, score: fuzzy.score, matchedId: matchedRecord._id },
            eventKeyPrefix: `fuzzy_${registeredUser._id}_${matchedRecord._id}`,
            io: req.app.get('io'),
          });
        }
      } catch (fErr) {
        console.warn('Fuzzy matching failed during public verify', fErr);
      }
    }

    // If hash or Levenshtein match found
    if (matchedRecord) {
      try {
        let resp = null;
        let mode = 'no-wallet';
        const recordHash = matchedRecord.normalizedHash || normalizedHash;
        if (walletAddress) {
          await ensureRecordHashStored(recordHash);
          resp = await contractService.mintSBT(walletAddress, '', recordHash);
          mode = resp && resp.local ? 'local' : 'onchain';
        }

        // update user record
        if (walletAddress) registeredUser.walletAddress = walletAddress;
        registeredUser.isVerified = true;
        registeredUser.documentHash = registeredUser.documentHash || recordHash;
        await registeredUser.save();

        // create institution admin notification (deduplicated)
        await notifyInstitutionAdmins({
          universityName: registeredUser.universityName,
          type: 'public_verified',
          title: 'Institutional Verification Succeeded',
          message: `${registeredUser.firstName} ${registeredUser.lastName} (${email}) completed verification (${verificationMethod}).`,
          payload: { email, walletAddress, verificationMethod, confidenceScore, userId: registeredUser._id },
          eventKeyPrefix: `pub_ver_${registeredUser._id}_${recordHash || hashHex}`,
          io: req.app.get('io'),
        });

        const confidencePercentage = confidenceScore !== null ? Math.round(confidenceScore * 100) : null;
        const reason = verificationMethod === 'levenshtein_similarity'
          ? `Verified via Levenshtein similarity with confidence score ${confidencePercentage}% (${confidenceScore}).`
          : 'Verified via exact 5-field hash match.';

        return res.json({
          verified: true,
          mode,
          verificationMethod,
          confidenceScore,
          confidencePercentage,
          reason,
          message: reason,
          resp,
          matchedRecord,
          extracted: extractedPayload,
        });
      } catch (e) {
        console.error('Public verify mint error (csv match)', e);
        return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
      }
    }

    // Fallback: existing document hash/textHash based flow
    let exists = await contractService.isDocumentHashStored(hashHex);
    if (!exists) {
      const textHash = await computeTextHashForFile(req.file.path, req.file.originalname);
      if (textHash) {
        const adm = await AdminDocument.findOne({ textHash });
        if (adm) exists = true;
      }
    }
    if (!exists) {
      const failReason = 'Hashes did not match and Levenshtein similarity did not reach the verification threshold. Document not found in admin dataset.';
      await notifyInstitutionAdmins({
        universityName: registeredUser.universityName,
        type: 'verification_attempt_failed_public',
        title: 'Verification Attempt Failed',
        message: `Marksheet verification failed for ${registeredUser.firstName} ${registeredUser.lastName} (${email}).`,
        payload: { email, walletAddress, docHash: hashHex, extracted: extractedPayload },
        eventKeyPrefix: `pub_vfail_${registeredUser._id}_${hashHex}`,
        io: req.app.get('io'),
      });
      return res.status(404).json({
        verified: false,
        verificationMethod: 'failed',
        reason: failReason,
        message: failReason,
        extracted: extractedPayload,
      });
    }

    // Document hash exists in admin store -> proceed to mint and mark user verified if present
    try {
      const resp = await contractService.mintSBT(walletAddress, '', hashHex);

      // update user record
      registeredUser.walletAddress = walletAddress;
      registeredUser.isVerified = true;
      registeredUser.documentHash = registeredUser.documentHash || hashHex;
      await registeredUser.save();

      await notifyInstitutionAdmins({
        universityName: registeredUser.universityName,
        type: 'public_verified',
        title: 'Institutional Verification Succeeded',
        message: `${registeredUser.firstName} ${registeredUser.lastName} (${email}) completed hash verification.`,
        payload: { email, walletAddress, docHash: hashHex, userId: registeredUser._id },
        eventKeyPrefix: `pub_ver_hash_${registeredUser._id}_${hashHex}`,
        io: req.app.get('io'),
      });

      const reason = 'Verified via exact document hash match.';
      return res.json({
        verified: true,
        mode: resp && resp.local ? 'local' : 'onchain',
        verificationMethod: 'document_hash',
        confidenceScore: 1,
        confidencePercentage: 100,
        reason,
        message: reason,
        resp,
        extracted: extractedPayload,
      });
    } catch (e) {
      console.error('Public verify mint error', e);
      return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error('Public verify route error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lightweight extraction endpoint: uploads a marksheet and returns extracted fields (no verification)
router.post('/extract-fields', upload.single('marksheet'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'marksheet is required' });

    const { extractedText, fields } = await extractDocumentFields(req.file.path, req.file.originalname, null, true);

    console.log('[extract-fields] uploaded file:', req.file.path, 'size:', req.file.size);
    const { name, institute, percentage, department, graduationYear } = fields;

    // If nothing could be extracted, provide helpful diagnostics
    if ((!extractedText || extractedText.trim().length === 0) || (!name && !institute && !percentage && !department && !graduationYear)) {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const diagnostics = {
        pdfParseAvailable: !!pdfParse,
        tesseractAvailable: !!tesseract,
        enableOcrEnv: process.env.ENABLE_OCR === 'true',
        fileExt: ext,
        fileSize: req.file.size,
      };
      return res.json({ extracted: { name, institute, percentage, department, graduationYear }, rawText: extractedText || '', diagnostic: diagnostics, message: 'No clear fields extracted. If you uploaded an image, enable OCR (ENABLE_OCR=true) and install tesseract.js, or upload a searchable PDF.' });
    }

    return res.json({ extracted: { name, institute, percentage, department, graduationYear }, rawText: extractedText.slice(0, 5000) });
  } catch (err) {
    console.error('extract-fields error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Debug route to list uploaded files
router.get("/debug-files", (req, res) => {
  try {
    const documentsDir = path.join(__dirname, '../uploads/documents');
    const profilesDir = path.join(__dirname, '../uploads/profiles');
    
    let result = {
      documentsDir: documentsDir,
      profilesDir: profilesDir,
      documentsExists: fs.existsSync(documentsDir),
      profilesExists: fs.existsSync(profilesDir),
      documents: [],
      profiles: []
    };
    
    if (fs.existsSync(documentsDir)) {
      result.documents = fs.readdirSync(documentsDir);
    }
    
    if (fs.existsSync(profilesDir)) {
      result.profiles = fs.readdirSync(profilesDir);
    }
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Serve uploaded files
router.get("/file/:filename", (req, res) => {
  try {
    const { filename } = req.params;
    
    console.log('Attempting to serve file:', filename);
    console.log('Current directory:', __dirname);
    
    // Check both documents and profiles directories
    const documentPath = path.join(__dirname, '../uploads/documents', filename);
    const profilePath = path.join(__dirname, '../uploads/profiles', filename);
    
    console.log('Checking document path:', documentPath);
    console.log('Checking profile path:', profilePath);
    
    let filePath = null;
    
    if (fs.existsSync(documentPath)) {
      filePath = documentPath;
      console.log('Found file in documents directory');
    } else if (fs.existsSync(profilePath)) {
      filePath = profilePath;
      console.log('Found file in profiles directory');
    }
    
    if (!filePath) {
      console.log('File not found in either directory');
      console.log('Available files in documents:');
      try {
        const documentsDir = path.join(__dirname, '../uploads/documents');
        if (fs.existsSync(documentsDir)) {
          const files = fs.readdirSync(documentsDir);
          console.log(files);
        } else {
          console.log('Documents directory does not exist');
        }
      } catch (e) {
        console.log('Error reading documents directory:', e.message);
      }
      
      return res.status(404).json({ message: "File not found" });
    }
    
    // Set appropriate headers based on file type
    const ext = path.extname(filename).toLowerCase();
    let contentType = 'application/octet-stream';
    
    switch (ext) {
      case '.pdf':
        contentType = 'application/pdf';
        break;
      case '.jpg':
      case '.jpeg':
        contentType = 'image/jpeg';
        break;
      case '.png':
        contentType = 'image/png';
        break;
      case '.doc':
        contentType = 'application/msword';
        break;
      case '.docx':
        contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        break;
    }
    
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    
    // Send the file
    res.sendFile(filePath);
    
  } catch (error) {
    console.error('Error serving file:', error);
    res.status(500).json({ message: "Error serving file" });
  }
});

// Serve Document Route - Alternative viewing method
router.get("/document/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    if (!user.documentLink) {
      return res.status(404).json({ message: "No document found" });
    }
    
    // Redirect to the Cloudinary URL
    res.redirect(user.documentLink);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Debug Route - Get current user's document info
router.get("/debug-document", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "No token provided" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    res.json({
      userId: user._id,
      documentLink: user.documentLink,
      profileUrl: user.profileUrl,
      hasDocument: !!user.documentLink,
      documentLinkLength: user.documentLink ? user.documentLink.length : 0
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Validate Document URL Route
router.get("/validate-document/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    if (!user.documentLink) {
      return res.status(404).json({ message: "No document found" });
    }
    
    // Test if the URL is accessible
    try {
      const response = await fetch(user.documentLink, { method: 'HEAD' });
      if (response.ok) {
        res.json({ 
          valid: true, 
          url: user.documentLink,
          contentType: response.headers.get('content-type')
        });
      } else {
        res.status(400).json({ 
          valid: false, 
          message: "Document URL is not accessible",
          status: response.status
        });
      }
    } catch (fetchError) {
      console.error("Error validating document URL:", fetchError);
      res.status(400).json({ 
        valid: false, 
        message: "Unable to validate document URL" 
      });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Get All Users (for network connections)
router.get("/", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const currentUser = await User.findById(decoded.id).populate('connections');
    if (!currentUser) return res.status(404).json({ message: "User not found" });

    // Get users who haven't received requests, sent incoming requests, or aren't connected
    const sentRequestUserIds = [];
    const allUsers = await User.find({}).select('connectionRequests');
    
    allUsers.forEach(user => {
      user.connectionRequests.forEach(req => {
        if (req.from.toString() === decoded.id && req.status === 'pending') {
          sentRequestUserIds.push(user._id.toString());
        }
      });
    });

    const receivedPendingUserIds = currentUser.connectionRequests
      .filter(req => req.status === 'pending' && req.from)
      .map(req => req.from.toString());
    const connectedUserIds = currentUser.connections.map(c => c._id.toString());
    const excludeIds = [...sentRequestUserIds, ...receivedPendingUserIds, ...connectedUserIds, decoded.id];
    
    // Role-based network visibility (Students/Alumni can connect with Employers & each other; Employers can connect with Students/Alumni)
    let roleFilter = {};
    if (currentUser.role === 'student') {
      roleFilter = { role: { $in: ['alumni', 'employer'] } };
    } else if (currentUser.role === 'alumni') {
      const uniRegex = buildUniversityMatchRegex(currentUser.universityName);
      roleFilter = { 
        $or: [
          { role: 'student' },
          { role: 'employer' },
          { role: 'alumni', universityName: uniRegex || currentUser.universityName }
        ]
      };
    } else if (currentUser.role === 'employer') {
      roleFilter = { role: { $in: ['student', 'alumni'] } };
    }
    
    const users = await User.find({ 
      _id: { $nin: excludeIds },
      ...roleFilter
    }).select("-password");
    
    // Add mutual connections count and connection timestamps
    const usersWithMutuals = await Promise.all(users.map(async (user) => {
      const mutualCount = await getMutualConnectionsCount(decoded.id, user._id);
      return {
        ...user.toObject(),
        mutualConnections: mutualCount
      };
    }));
    
    res.json(usersWithMutuals);
  } catch (err) {
    console.error(err);
    res.status(401).json({ 
      message: "Authentication failed", 
      requiresLogin: true 
    });
  }
});

// Save wallet address for authenticated user
router.post('/set-wallet', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const { walletAddress } = req.body;
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress required' });

    user.walletAddress = walletAddress;
    await user.save();
    res.json({ success: true, walletAddress });
  } catch (err) {
    console.error('Set wallet error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: upload multiple documents (multipart field 'documents') and store their SHA-256 on-chain
router.post('/admin/upload-dataset', upload.array('documents', 20), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  const user = await User.findById(decoded.id);
  if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

  if (!req.files || req.files.length === 0) return res.status(400).json({ message: 'No files uploaded' });

  // preflight: limit number of files and approximate total size to avoid OOM/CPU spikes
  const MAX_FILES = 20;
  const MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50MB total
  if (req.files.length > MAX_FILES) return res.status(400).json({ message: `Too many files. Max ${MAX_FILES} allowed per request.` });
  let totalBytes = 0;
  for (const f of req.files) totalBytes += f.size || 0;
  if (totalBytes > MAX_TOTAL_BYTES) return res.status(400).json({ message: `Total upload size too large. Max ${MAX_TOTAL_BYTES} bytes allowed.` });

    const results = [];
    for (const file of req.files) {
      const fileBuffer = fs.readFileSync(file.path);
      const hashHex = '0x' + sha256Buffer(fileBuffer);
      try {
        // compute textHash via PDF text extraction or OCR (if available)
        let textHash = await computeTextHashForFile(file.path, file.originalname);

        const resp = await contractService.storeDocumentHash(hashHex);

        // Persist AdminDocument record for auditing and admin UI
        try {
          await AdminDocument.create({
            filename: file.filename,
            originalName: file.originalname,
            hash: hashHex,
            textHash: textHash,
            uploadedBy: user._id,
          });
        } catch (admErr) {
          console.warn('Failed to persist AdminDocument for', file.filename, admErr);
        }

        // contractService either returns tx-like object or local store result
        if (resp && resp.local) {
          results.push({ filename: file.filename, hash: hashHex, status: 'stored-local', info: resp });
        } else {
          results.push({ filename: file.filename, hash: hashHex, status: 'stored-onchain', tx: resp });
        }
      } catch (e) {
        console.error('Error storing hash for', file.filename, e && e.message ? e.message : e);
        results.push({ filename: file.filename, hash: hashHex, status: 'error', error: e && e.message ? e.message : String(e) });
      }
    }

    res.json({ results });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: upload CSV of past students with fields Name, Institute, Percentage
// CSV field names (header) may be: name,institute,percentage (case-insensitive)
// Simple ping route for admin to verify backend mount
router.get('/admin/ping', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ ok: false, message: 'Authentication required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ ok: false, message: 'Admin access required' });
    res.json({ ok: true, message: 'pong' });
  } catch (err) {
    console.error('Admin ping error', err);
    res.status(500).json({ ok: false, message: 'Server error' });
  }
});
router.post('/admin/upload-csv', upload.single('csvFile'), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    if (!req.file) return res.status(400).json({ message: 'CSV file is required (field: csvFile)' });

    const ext = path.extname(req.file.originalname).toLowerCase();
    let records = [];

    if (ext === '.xls' || ext === '.xlsx') {
      // Excel file: try to parse with 'xlsx' package if available
      let xlsx = null;
      try { xlsx = require('xlsx'); } catch (e) { xlsx = null; }
      if (!xlsx) {
        return res.status(500).json({ message: "Excel parsing requires the 'xlsx' package. Install it: npm install xlsx" });
      }
      try {
        const workbook = xlsx.readFile(req.file.path);
        const sheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[sheetName];
        records = xlsx.utils.sheet_to_json(sheet, { defval: '' });
      } catch (e) {
        console.error('Failed to parse Excel file', e);
        return res.status(400).json({ message: 'Failed to parse Excel file' });
      }
    } else {
      const csvBuffer = fs.readFileSync(req.file.path);
      const csvText = csvBuffer.toString('utf8');

      // Try csv-parse if available
      let parse = null;
      try { parse = require('csv-parse/lib/sync'); } catch (e) { parse = null; }

      if (parse) {
        try {
          records = parse(csvText, { columns: true, skip_empty_lines: true });
        } catch (e) {
          console.warn('csv-parse failed, falling back to simple parse', e);
        }
      }

      if (!records || records.length === 0) {
        // simple fallback: split lines, expect header
        const lines = csvText.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
        if (lines.length <= 1) return res.status(400).json({ message: 'CSV has no data rows' });
        const headers = lines[0].split(',').map(h=>h.trim().toLowerCase());
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(',');
          const obj = {};
          headers.forEach((h, idx) => obj[h] = (cols[idx] || '').trim());
          records.push(obj);
        }
      }
    }

    const results = [];
    for (const r of records) {
      const name = (r.name || r.Name || r.NAME || r['student name'] || '').trim();
      const institute = (r.institute || r.Institute || r.college || r['college name'] || r['institute name'] || '').trim();
      const percentage = (r.percentage || r.Percentage || r.marks || r['percent'] || '').toString().trim();
      const department = (r.department || r.Department || r.DEPARTMENT || r.dept || r.Dept || r['department name'] || r.branch || r.Branch || r.major || r.Major || '').toString().trim();
      const graduationYear = (r.graduationYear || r.graduationyear || r.GraduationYear || r.GRADUATIONYEAR || r['graduation year'] || r['Graduation Year'] || r['passing year'] || r['Passing Year'] || r.passingYear || r.year || r.Year || '').toString().trim();
      if (!name || !institute || !percentage || !department || !graduationYear) {
        results.push({ row: r, status: 'skipped', reason: 'missing fields' });
        continue;
      }

      const normalizedHash = computeNormalizedRecordHash(name, institute, percentage, department, graduationYear);

      try {
        await AdminRecord.create({ name, institute, percentage, department, graduationYear, normalizedHash, uploadedBy: user._id });
      } catch (e) {
        console.warn('Failed to persist AdminRecord', e);
      }

      try {
        await ensureRecordHashStored(normalizedHash);
      } catch (e) {
        console.warn('Failed to store normalizedHash on chain/local', e);
      }

      results.push({ name, institute, percentage, department, graduationYear, normalizedHash, status: 'stored' });
    }

    res.json({ results });
  } catch (err) {
    console.error('Admin upload CSV error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Alumni: verify marksheet
// Accepts multipart file (marksheet image/pdf) under 'marksheet' OR JSON body with fields: name, institute, percentage, department, graduationYear
router.post('/verify-marksheet', upload.single('marksheet'), async (req, res) => {
  try {
    let name = req.body.name || '';
    let institute = req.body.institute || '';
    let percentage = req.body.percentage || '';
    let department = req.body.department || '';
    let graduationYear = req.body.graduationYear || '';
    let docGraduationYear = '';

    if (req.file) {
      const { fields: docFields } = await extractDocumentFields(req.file.path, req.file.originalname, null, false);
      docGraduationYear = docFields.graduationYear || '';
      if (!name) name = docFields.name;
      if (!institute) institute = docFields.institute;
      if (!percentage) percentage = docFields.percentage;
      if (!department) department = docFields.department;
      if (!graduationYear) graduationYear = docFields.graduationYear;
    }

    if (req.body.email) {
      const initialCheck = await verifyInitialSignupDetails(req.body.email, docGraduationYear, graduationYear);
      if (!initialCheck.ok) {
        return res.status(initialCheck.status).json({ verified: false, message: initialCheck.message });
      }
    }

    if (!name || !institute || !percentage || !department || !graduationYear) {
      return res.status(400).json({ message: 'Could not extract Name/Institute/Percentage/Department/Graduation Year. Provide fields or upload clearer marksheet.' });
    }

    const normalizedHash = computeNormalizedRecordHash(name, institute, percentage, department, graduationYear);

    // check contract store or AdminRecord
    let matchedRecord = null;
    let exists = await contractService.isDocumentHashStored(normalizedHash);
    if (!exists) {
      const rec = await AdminRecord.findOne({ normalizedHash });
      if (rec) {
        exists = true;
        matchedRecord = rec;
      }
    }

    let verificationMethod = exists ? 'exact_hash' : null;
    let confidenceScore = exists ? 1 : null;
    if (!exists) {
      // try fuzzy match on AdminRecord when exact hash or chain lookup fails
      try {
        const fuzzy = await fuzzyFindAdminRecord(name, institute, percentage, department, graduationYear, 0.78);
        if (fuzzy && fuzzy.record) {
          matchedRecord = fuzzy.record;
          exists = true;
          verificationMethod = 'levenshtein_similarity';
          confidenceScore = Number(fuzzy.score.toFixed(4));
          // attach score to payload
          try {
            await Notification.create({ type: 'marksheet_fuzzy_match', message: `Fuzzy match for ${name}`, payload: { name, institute, percentage, department, graduationYear, score: fuzzy.score, matchedId: matchedRecord._id } });
          } catch (nErr) { console.warn('Failed to create notification for fuzzy match', nErr); }
        }
      } catch (fErr) { console.warn('Fuzzy matching failed', fErr); }
    }

    if (!exists) {
      const failReason = 'Hashes did not match and Levenshtein similarity did not reach the verification threshold.';
      // create notification for admins
      try {
        await Notification.create({ type: 'marksheet_verify_failed', message: `Marksheet verify failed for ${name}`, payload: { name, institute, percentage, department, graduationYear, normalizedHash } });
      } catch (nErr) { console.warn('Failed to create notification for marksheet fail', nErr); }
      return res.status(404).json({ verified: false, verificationMethod: 'failed', reason: failReason, message: failReason });
    }

    const confidencePercentage = confidenceScore !== null ? Math.round(confidenceScore * 100) : null;
    const successReason = verificationMethod === 'levenshtein_similarity'
      ? `Verified via Levenshtein similarity with confidence score ${confidencePercentage}% (${confidenceScore}).`
      : 'Verified via exact 5-field hash match.';

    // match found -> optionally mint SBT if wallet provided
    const walletAddress = req.body.walletAddress || null;
    if (walletAddress) {
      try {
        const recordHash = (matchedRecord && matchedRecord.normalizedHash) || normalizedHash;
        if (matchedRecord) {
          await ensureRecordHashStored(recordHash);
        }
        const resp = await contractService.mintSBT(walletAddress, '', recordHash);
        // mark user as verified if exists
        const user = await User.findOne({ walletAddress });
        if (user) { user.isVerified = true; await user.save(); }
        await Notification.create({ type: 'marksheet_verified', message: `Marksheet verified for ${name}`, payload: { name, institute, percentage, department, graduationYear, walletAddress, resp } });
        return res.json({ verified: true, verificationMethod, confidenceScore, confidencePercentage, reason: successReason, message: successReason, resp });
      } catch (e) {
        console.error('Marksheet mint error', e);
        return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
      }
    }

    return res.json({ verified: true, verificationMethod, confidenceScore, confidencePercentage, reason: successReason, message: successReason });
  } catch (err) {
    console.error('Verify marksheet error', err);
    res.status(500).json({ message: 'Server error' });
  }
});


// Helper to notify Admins of a specific institution about verification activity
async function notifyInstitutionAdmins({ universityName, type, title, message, payload, eventKeyPrefix, io }) {
  try {
    const uniRegex = buildUniversityMatchRegex(universityName);
    const admins = uniRegex
      ? await User.find({ role: 'admin', universityName: uniRegex }).select('_id role universityName')
      : [];
    if (admins.length === 0) return [];
    return await createNotificationsForRecipients({
      recipients: admins,
      type,
      category: 'admin',
      title,
      message,
      universityName,
      eventKeyPrefix,
      payload,
      io,
    });
  } catch (err) {
    console.warn('notifyInstitutionAdmins failed:', err.message);
    return [];
  }
}

// List notifications (admin only). Supports query params: page, limit, unread=true
router.get('/notifications', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 25, 100);
    const skip = (page - 1) * limit;

    const filter = {
      recipient: requester._id,
      category: { $in: ['admin', 'campaign'] },
    };
    if (req.query.unread === 'true') filter.read = false;

    const [items, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing notifications', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Mark all notifications as read for authenticated user (optionally filtered by category)
router.put('/notifications/read-all', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester) return res.status(404).json({ message: 'User not found' });

    const filter = { recipient: requester._id, read: false };
    if (req.body && req.body.category && req.body.category !== 'all' && req.body.category !== 'unread') {
      filter.category = req.body.category === 'connections'
        ? 'connection'
        : req.body.category === 'jobs'
        ? 'job'
        : req.body.category;
    }

    const result = await Notification.updateMany(filter, { $set: { read: true } });
    res.json({ success: true, modifiedCount: result.modifiedCount || 0 });
  } catch (err) {
    console.error('Error marking all notifications read', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Mark notification as read (owner of notification or admin)
router.put('/notifications/:id/read', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester) return res.status(404).json({ message: 'User not found' });

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ message: 'Invalid id' });

    const note = await Notification.findById(id);
    if (!note) return res.status(404).json({ message: 'Notification not found' });

    const isOwner = note.recipient && String(note.recipient) === String(requester._id);
    if (!isOwner && requester.role !== 'admin') {
      return res.status(403).json({ message: 'Not authorized to update this notification' });
    }

    note.read = true;
    await note.save();
    res.json({ success: true, notification: formatNotificationForClient(note) });
  } catch (err) {
    console.error('Error marking notification read', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin-initiated verification/mint
// Accepts: { adminDocumentId } OR multipart upload with 'documentFile' and walletAddress in body
router.post('/admin/verify-user', upload.single('documentFile'), async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const adminUser = await User.findById(decoded.id);
    if (!adminUser || adminUser.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

  const { adminDocumentId, walletAddress, docHash: providedDocHash } = req.body;

    let docHash = null;

    if (adminDocumentId) {
      if (!mongoose.Types.ObjectId.isValid(adminDocumentId)) return res.status(400).json({ message: 'Invalid adminDocumentId' });
      const adm = await require('../models/AdminDocument').findById(adminDocumentId);
      if (!adm) return res.status(404).json({ message: 'AdminDocument not found' });
      docHash = adm.hash;
    } else if (providedDocHash) {
      // docHash provided directly
      docHash = providedDocHash;
    } else if (req.file) {
      const fileBuffer = fs.readFileSync(req.file.path);
      docHash = '0x' + sha256Buffer(fileBuffer);
    } else {
      return res.status(400).json({ message: 'Either adminDocumentId or documentFile must be provided' });
    }

    // confirm the docHash exists in store
      let exists = await contractService.isDocumentHashStored(docHash);
      // if binary hash not stored, try textHash based lookup
      let matchedAdminDoc = null;
      if (!exists) {
        // try find admin document by textHash if providedDocHash looks like a text-derived hash length
        if (!!pdfParse) {
          // compute textHash from providedDocHash only if the incoming was a file -- handled elsewhere
        }
        // try find AdminDocument by hash or textHash
        matchedAdminDoc = await AdminDocument.findOne({ $or: [ { hash: docHash }, { textHash: docHash } ] }).lean();
        if (matchedAdminDoc) exists = true;
      }
      if (!exists) {
      await createNotificationsForRecipients({
        recipients: [adminUser],
        type: 'admin_verify_failed',
        category: 'admin',
        title: 'Verification Dataset Mismatch',
        message: `Document verification failed for wallet check (hash not in institutional store).`,
        universityName: adminUser.universityName,
        eventKeyPrefix: `adm_vfail_${docHash}_${Date.now()}`,
        payload: { adminId: adminUser._id, docHash },
        io: req.app.get('io'),
      });
      return res.status(404).json({ message: 'Document hash not stored' });
    }

    // need walletAddress to mint
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress is required to mint' });

    try {
      const resp = await contractService.mintSBT(walletAddress, '', docHash);

      // mark user verified if exists
      const user = await User.findOne({ walletAddress });
      if (user) {
        user.isVerified = true;
        await user.save();
      }

      // persist notification about admin-initiated verify
      await createNotificationsForRecipients({
        recipients: [adminUser],
        type: 'admin_verified',
        category: 'admin',
        title: 'User Verified',
        message: `Verified account for wallet ${walletAddress}.`,
        universityName: adminUser.universityName,
        eventKeyPrefix: `adm_ver_${docHash}_${walletAddress}`,
        payload: { adminId: adminUser._id, walletAddress, docHash, resp },
        io: req.app.get('io'),
      });

      res.json({ success: true, resp });
    } catch (e) {
      console.error('Admin verify/mint error', e);
      res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error('Admin verify route error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Admin: list users (optionally filter by role) for role-specific dashboards
router.get('/admin/users', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const roleFilter = req.query.role;
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const filter = {};
    if (roleFilter) filter.role = roleFilter;

    const [items, total] = await Promise.all([
      User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing users for admin', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// List AdminDocuments (admin only) - helpful for UI to select existing dataset entries
router.get('/admin-documents', async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id);
    if (!requester || requester.role !== 'admin') return res.status(403).json({ message: 'Admin access required' });

    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      require('../models/AdminDocument').find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      require('../models/AdminDocument').countDocuments({}),
    ]);

    res.json({ page, limit, total, items });
  } catch (err) {
    console.error('Error listing admin documents', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Alumni: upload a single document to verify against on-chain hashes and mint SBT if matched
router.post('/verify-document', upload.single('documentFile'), async (req, res) => {
  try {
    // alumni provides their walletAddress in body
    const { walletAddress } = req.body;
    if (!walletAddress) return res.status(400).json({ message: 'walletAddress is required' });

    if (!req.file) return res.status(400).json({ message: 'Document file is required' });

    const fileBuffer = fs.readFileSync(req.file.path);
    const hashHex = '0x' + sha256Buffer(fileBuffer);

    let exists = await contractService.isDocumentHashStored(hashHex);
    if (!exists) {
      const textHash = await computeTextHashForFile(req.file.path, req.file.originalname);
      if (textHash) {
        const adm = await AdminDocument.findOne({ textHash });
        if (adm) exists = true;
      }
    }
    if (!exists) {
      // notify institution admins when matched user exists or skip arbitrary noise
      try {
        const matchedWalletUser = await User.findOne({ walletAddress }).select('universityName');
        if (matchedWalletUser?.universityName) {
          await notifyInstitutionAdmins({
            universityName: matchedWalletUser.universityName,
            type: 'verification_attempt_failed',
            title: 'Verification Attempt Failed',
            message: `Document verification failed for wallet ${walletAddress}.`,
            payload: { walletAddress, docHash: hashHex },
            eventKeyPrefix: `ver_fail_${hashHex}_${Date.now()}`,
            io: req.app.get('io'),
          });
        }
      } catch (nErr) {
        console.warn('Failed to create failed verification notification', nErr);
      }
      return res.status(404).json({ verified: false, message: 'Document not found' });
    }

    // Mint SBT to walletAddress. tokenUri can be an IPFS URL if available.
    const tokenUri = '';
    try {
      const resp = await contractService.mintSBT(walletAddress, tokenUri, hashHex);

      // If local mode, resp will include local: true
      if (resp && resp.local) {
        const user = await User.findOne({ walletAddress });
        if (user) {
          user.isVerified = true;
          await user.save();
        }
        if (user?.universityName) {
          await notifyInstitutionAdmins({
            universityName: user.universityName,
            type: 'verification',
            title: 'Institutional Verification Completed',
            message: `${user.firstName} ${user.lastName} verified via document hash (local mint).`,
            payload: { walletAddress, tokenId: resp.tokenId, docHash: hashHex, userId: user._id },
            eventKeyPrefix: `ver_ok_${user._id}_${hashHex}`,
            io: req.app.get('io'),
          });
        }
        return res.json({ verified: true, mode: 'local', detail: resp });
      }

      // On-chain mode: resp likely contains transaction information
      const txHash = resp && (resp.transactionHash || resp.hash || resp.txHash) ? (resp.transactionHash || resp.hash || resp.txHash) : null;
      const userFound = await User.findOne({ walletAddress });
      if (userFound) {
        userFound.isVerified = true;
        await userFound.save();
        if (userFound.universityName) {
          await notifyInstitutionAdmins({
            universityName: userFound.universityName,
            type: 'verification',
            title: 'Institutional Verification Completed',
            message: `${userFound.firstName} ${userFound.lastName} verified on-chain.`,
            payload: { walletAddress, txHash, docHash: hashHex, userId: userFound._id },
            eventKeyPrefix: `ver_ok_${userFound._id}_${hashHex}`,
            io: req.app.get('io'),
          });
        }
      }

      res.json({ verified: true, mode: 'onchain', txHash, raw: resp });
    } catch (e) {
      console.error('Minting error', e && e.message ? e.message : e);
      res.status(500).json({ message: 'Minting failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Public (no auth) verification request endpoint
// Accepts multipart: documentFile (required), fields: email (required), walletAddress (optional)
router.post('/public/verify-request', upload.single('documentFile'), async (req, res) => {
  try {
    const { email } = req.body;
    const walletAddress = req.body.walletAddress || null;
    if (!email) return res.status(400).json({ message: 'email is required' });
    if (!req.file) return res.status(400).json({ message: 'documentFile is required' });

    const fileBuffer = fs.readFileSync(req.file.path);
    const hashHex = '0x' + sha256Buffer(fileBuffer);

    // Extract name/institute/percentage/department/graduationYear from uploaded file
    const { fields: docFields } = await extractDocumentFields(req.file.path, req.file.originalname, fileBuffer, false);

    const extName = req.body.name || docFields.name || '';
    const extInstitute = req.body.institute || docFields.institute || '';
    const extPercentage = req.body.percentage || docFields.percentage || '';
    const extDepartment = req.body.department || docFields.department || '';
    const extGraduationYear = req.body.graduationYear || docFields.graduationYear || '';

    const extractedPayload = {
      name: extName,
      institute: extInstitute,
      percentage: extPercentage,
      department: extDepartment,
      graduationYear: extGraduationYear,
    };

    // Initial check: email and graduationYear must match the user's registration/signup details
    const initialCheck = await verifyInitialSignupDetails(email, docFields.graduationYear, extGraduationYear);
    if (!initialCheck.ok) {
      return res.status(initialCheck.status).json({
        verified: false,
        verificationMethod: 'initial_check_failed',
        reason: initialCheck.message,
        message: initialCheck.message,
        extracted: extractedPayload,
      });
    }
    const registeredUser = initialCheck.user;

    // Step 1: 5-field hash verification against AdminRecord / chain store
    let matchedRecord = null;
    let normalizedHash = null;
    let verificationMethod = null;
    let confidenceScore = null;
    if (extName && extInstitute && extPercentage && extDepartment && extGraduationYear) {
      normalizedHash = computeNormalizedRecordHash(extName, extInstitute, extPercentage, extDepartment, extGraduationYear);
      const hashStored = await contractService.isDocumentHashStored(normalizedHash);
      const exactRecord = await AdminRecord.findOne({ normalizedHash }).lean();
      if (exactRecord || hashStored) {
        matchedRecord = exactRecord || { ...extractedPayload, normalizedHash };
        verificationMethod = 'exact_hash';
        confidenceScore = 1;
      }
    }

    // Step 2: Levenshtein similarity fallback across all 5 fields
    if (!matchedRecord && (extName || extInstitute || extPercentage || extDepartment || extGraduationYear)) {
      try {
        const fuzzy = await fuzzyFindAdminRecord(
          extName,
          extInstitute,
          extPercentage,
          extDepartment,
          extGraduationYear,
          0.78
        );
        if (fuzzy && fuzzy.record) {
          matchedRecord = fuzzy.record;
          verificationMethod = 'levenshtein_similarity';
          confidenceScore = Number(fuzzy.score.toFixed(4));
          await notifyInstitutionAdmins({
            universityName: registeredUser.universityName,
            type: 'marksheet_fuzzy_match',
            title: 'Fuzzy Verification Match',
            message: `Fuzzy verification match for ${extName || email} (${Math.round(fuzzy.score * 100)}%).`,
            payload: { email, ...extractedPayload, score: fuzzy.score, matchedId: matchedRecord._id },
            eventKeyPrefix: `fuzzy_${registeredUser._id}_${matchedRecord._id}`,
            io: req.app.get('io'),
          });
        }
      } catch (fErr) {
        console.warn('Fuzzy matching failed during public verify', fErr);
      }
    }

    // If hash or Levenshtein match found
    if (matchedRecord) {
      try {
        let resp = null;
        let mode = 'no-wallet';
        const recordHash = matchedRecord.normalizedHash || normalizedHash;
        if (walletAddress) {
          await ensureRecordHashStored(recordHash);
          resp = await contractService.mintSBT(walletAddress, '', recordHash);
          mode = resp && resp.local ? 'local' : 'onchain';
        }

        // update user record
        if (walletAddress) registeredUser.walletAddress = walletAddress;
        registeredUser.isVerified = true;
        registeredUser.documentHash = registeredUser.documentHash || recordHash;
        await registeredUser.save();

        // create institution admin notification (deduplicated)
        await notifyInstitutionAdmins({
          universityName: registeredUser.universityName,
          type: 'public_verified',
          title: 'Institutional Verification Succeeded',
          message: `${registeredUser.firstName} ${registeredUser.lastName} (${email}) completed verification (${verificationMethod}).`,
          payload: { email, walletAddress, verificationMethod, confidenceScore, userId: registeredUser._id },
          eventKeyPrefix: `pub_ver_${registeredUser._id}_${recordHash || hashHex}`,
          io: req.app.get('io'),
        });

        const confidencePercentage = confidenceScore !== null ? Math.round(confidenceScore * 100) : null;
        const reason = verificationMethod === 'levenshtein_similarity'
          ? `Verified via Levenshtein similarity with confidence score ${confidencePercentage}% (${confidenceScore}).`
          : 'Verified via exact 5-field hash match.';

        return res.json({
          verified: true,
          mode,
          verificationMethod,
          confidenceScore,
          confidencePercentage,
          reason,
          message: reason,
          resp,
          matchedRecord,
          extracted: extractedPayload,
        });
      } catch (e) {
        console.error('Public verify mint error (csv match)', e);
        return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
      }
    }

    // Fallback: existing document hash/textHash based flow
    let exists = await contractService.isDocumentHashStored(hashHex);
    if (!exists) {
      const textHash = await computeTextHashForFile(req.file.path, req.file.originalname);
      if (textHash) {
        const adm = await AdminDocument.findOne({ textHash });
        if (adm) exists = true;
      }
    }
    if (!exists) {
      const failReason = 'Hashes did not match and Levenshtein similarity did not reach the verification threshold. Document not found in admin dataset.';
      await notifyInstitutionAdmins({
        universityName: registeredUser.universityName,
        type: 'verification_attempt_failed_public',
        title: 'Verification Attempt Failed',
        message: `Marksheet verification failed for ${registeredUser.firstName} ${registeredUser.lastName} (${email}).`,
        payload: { email, walletAddress, docHash: hashHex, extracted: extractedPayload },
        eventKeyPrefix: `pub_vfail_${registeredUser._id}_${hashHex}`,
        io: req.app.get('io'),
      });
      return res.status(404).json({
        verified: false,
        verificationMethod: 'failed',
        reason: failReason,
        message: failReason,
        extracted: extractedPayload,
      });
    }

    // Document hash exists in admin store -> proceed to mint and mark user verified if present
    try {
      const resp = await contractService.mintSBT(walletAddress, '', hashHex);

      // update user record
      registeredUser.walletAddress = walletAddress;
      registeredUser.isVerified = true;
      registeredUser.documentHash = registeredUser.documentHash || hashHex;
      await registeredUser.save();

      await notifyInstitutionAdmins({
        universityName: registeredUser.universityName,
        type: 'public_verified',
        title: 'Institutional Verification Succeeded',
        message: `${registeredUser.firstName} ${registeredUser.lastName} (${email}) completed hash verification.`,
        payload: { email, walletAddress, docHash: hashHex, userId: registeredUser._id },
        eventKeyPrefix: `pub_ver_hash_${registeredUser._id}_${hashHex}`,
        io: req.app.get('io'),
      });

      const reason = 'Verified via exact document hash match.';
      return res.json({
        verified: true,
        mode: resp && resp.local ? 'local' : 'onchain',
        verificationMethod: 'document_hash',
        confidenceScore: 1,
        confidencePercentage: 100,
        reason,
        message: reason,
        resp,
        extracted: extractedPayload,
      });
    } catch (e) {
      console.error('Public verify mint error', e);
      return res.status(500).json({ message: 'Mint failed', error: e && e.message ? e.message : String(e) });
    }
  } catch (err) {
    console.error('Public verify route error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Lightweight extraction endpoint: uploads a marksheet and returns extracted fields (no verification)
router.post('/extract-fields', upload.single('marksheet'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'marksheet is required' });

    const { extractedText, fields } = await extractDocumentFields(req.file.path, req.file.originalname, null, true);

    console.log('[extract-fields] uploaded file:', req.file.path, 'size:', req.file.size);
    const { name, institute, percentage, department, graduationYear } = fields;

    // If nothing could be extracted, provide helpful diagnostics
    if ((!extractedText || extractedText.trim().length === 0) || (!name && !institute && !percentage && !department && !graduationYear)) {
      const ext = path.extname(req.file.originalname).toLowerCase();
      const diagnostics = {
        pdfParseAvailable: !!pdfParse,
        tesseractAvailable: !!tesseract,
        enableOcrEnv: process.env.ENABLE_OCR === 'true',
        fileExt: ext,
        fileSize: req.file.size,
      };
      return res.json({ extracted: { name, institute, percentage, department, graduationYear }, rawText: extractedText || '', diagnostic: diagnostics, message: 'No clear fields extracted. If you uploaded an image, enable OCR (ENABLE_OCR=true) and install tesseract.js, or upload a searchable PDF.' });
    }

    return res.json({ extracted: { name, institute, percentage, department, graduationYear }, rawText: extractedText.slice(0, 5000) });
  } catch (err) {
    console.error('extract-fields error', err);
    res.status(500).json({ message: 'Server error' });
  }
});

// Debug route to list uploaded files
router.get("/debug-files", (req, res) => {
  try {
    const documentsDir = path.join(__dirname, '../uploads/documents');
    const profilesDir = path.join(__dirname, '../uploads/profiles');
    
    let result = {
      documentsDir: documentsDir,
      profilesDir: profilesDir,
      documentsExists: fs.existsSync(documentsDir),
      profilesExists: fs.existsSync(profilesDir),
      documents: [],
      profiles: []
    };
    
    if (fs.existsSync(documentsDir)) {
      result.documents = fs.readdirSync(documentsDir);
    }
    
    if (fs.existsSync(profilesDir)) {
      result.profiles = fs.readdirSync(profilesDir);
    }
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Serve uploaded files
router.get("/file/:filename", (req, res) => {
  try {
    const { filename } = req.params;
    
    console.log('Attempting to serve file:', filename);
    console.log('Current directory:', __dirname);
    
    // Check both documents and profiles directories
    const documentPath = path.join(__dirname, '../uploads/documents', filename);
    const profilePath = path.join(__dirname, '../uploads/profiles', filename);
    
    console.log('Checking document path:', documentPath);
    console.log('Checking profile path:', profilePath);
    
    let filePath = null;
    
    if (fs.existsSync(documentPath)) {
      filePath = documentPath;
      console.log('Found file in documents directory');
    } else if (fs.existsSync(profilePath)) {
      filePath = profilePath;
      console.log('Found file in profiles directory');
    }
    
    if (!filePath) {
      console.log('File not found in either directory');
      console.log('Available files in documents:');
      try {
        const documentsDir = path.join(__dirname, '../uploads/documents');
        if (fs.existsSync(documentsDir)) {
          const files = fs.readdirSync(documentsDir);
          console.log(files);
        } else {
          console.log('Documents directory does not exist');
        }
      } catch (e) {
        console.log('Error reading documents directory:', e.message);
      }
      
      return res.status(404).json({ message: "File not found" });
    }
    
    // Set appropriate headers based on file type
    const ext = path.extname(filename).toLowerCase();
    let contentType = 'application/octet-stream';
    
    switch (ext) {
      case '.pdf':
        contentType = 'application/pdf';
        break;
      case '.jpg':
      case '.jpeg':
        contentType = 'image/jpeg';
        break;
      case '.png':
        contentType = 'image/png';
        break;
      case '.doc':
        contentType = 'application/msword';
        break;
      case '.docx':
        contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        break;
    }
    
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    
    // Send the file
    res.sendFile(filePath);
    
  } catch (error) {
    console.error('Error serving file:', error);
    res.status(500).json({ message: "Error serving file" });
  }
});

// Serve Document Route - Alternative viewing method
router.get("/document/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    if (!user.documentLink) {
      return res.status(404).json({ message: "No document found" });
    }
    
    // Redirect to the Cloudinary URL
    res.redirect(user.documentLink);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Debug Route - Get current user's document info
router.get("/debug-document", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "No token provided" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    res.json({
      userId: user._id,
      documentLink: user.documentLink,
      profileUrl: user.profileUrl,
      hasDocument: !!user.documentLink,
      documentLinkLength: user.documentLink ? user.documentLink.length : 0
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Validate Document URL Route
router.get("/validate-document/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    
    if (!user.documentLink) {
      return res.status(404).json({ message: "No document found" });
    }
    
    // Test if the URL is accessible
    try {
      const response = await fetch(user.documentLink, { method: 'HEAD' });
      if (response.ok) {
        res.json({ 
          valid: true, 
          url: user.documentLink,
          contentType: response.headers.get('content-type')
        });
      } else {
        res.status(400).json({ 
          valid: false, 
          message: "Document URL is not accessible",
          status: response.status
        });
      }
    } catch (fetchError) {
      console.error("Error validating document URL:", fetchError);
      res.status(400).json({ 
        valid: false, 
        message: "Unable to validate document URL" 
      });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// ==================== JOB MANAGEMENT ROUTES ====================

const SKILL_MATCH_THRESHOLD = 50;

// Helper function to send email notification
async function sendEmailNotification(email, subject, message) {
  // This is now handled by the notification service
  console.log(`📧 Email notification: ${email} - ${subject}`);
  return true;
}

// Helper function to send call notification
async function makeVoiceCall(phoneNumber, message) {
  // This is now handled by the notification service
  console.log(`📞 Voice call: ${phoneNumber} - ${message}`);
  return true;
}

// Create a new job (Alumni & Employer)
router.post("/jobs", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (!['alumni', 'employer'].includes(user.role)) {
      return res.status(403).json({ message: "Only alumni and employers can post jobs" });
    }

    const {
      title,
      description,
      company,
      location,
      jobType,
      salaryRange,
      requiredSkills,
      requirements,
      responsibilities,
      qualifications,
      experienceLevel,
      benefits,
      applicationDeadline,
    } = req.body;

    if (!title || !description || !company || !location || !jobType) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    const normalizedRequiredSkills = normalizeJobSkills(requiredSkills);

    const newJob = await Job.create({
      title,
      description,
      company,
      location,
      jobType,
      salaryRange,
      requiredSkills: normalizedRequiredSkills,
      requirements,
      responsibilities,
      qualifications,
      experienceLevel,
      benefits,
      applicationDeadline: applicationDeadline ? new Date(applicationDeadline) : null,
      postedBy: user._id,
    });

    // Notify eligible recipients about the newly published job
    const studentsToNotify = [];
    const seenRecipientIds = new Set();
    const sentEmailAddresses = new Set();
    const notificationPromises = [];
    let matchedRecipientsCount = 0;
    const io = req.app.get('io');

    let eligibleRecipients = [];
    if (user.role === 'employer') {
      // Employer jobs are open to both Students and Alumni across the platform
      eligibleRecipients = await User.find({
        role: { $in: ['student', 'alumni'] },
        _id: { $ne: user._id },
      }).select('_id firstName email contactNumber skills openToWork role universityName');
    } else {
      // Alumni referral jobs notify same-institution Students
      const uniRegex = buildUniversityMatchRegex(user.universityName);
      eligibleRecipients = uniRegex
        ? await User.find({
            role: 'student',
            universityName: uniRegex,
            _id: { $ne: user._id },
          }).select('_id firstName email contactNumber skills openToWork role universityName')
        : [];
    }

    const isEmployerPost = user.role === 'employer';
    for (const recipient of eligibleRecipients) {
      const recipientIdStr = String(recipient._id);
      if (seenRecipientIds.has(recipientIdStr)) continue;
      seenRecipientIds.add(recipientIdStr);
      studentsToNotify.push(recipient._id);

      const matchPct =
        Array.isArray(recipient.skills) && recipient.skills.length > 0
          ? calculateSkillMatch(normalizedRequiredSkills, recipient.skills, { jobTitle: title })
          : 0;
      const roundedMatchPct = Number.isFinite(matchPct) ? Math.round(matchPct) : 0;
      const isSkillMatch = Number.isFinite(matchPct) && matchPct >= SKILL_MATCH_THRESHOLD;

      if (isSkillMatch) {
        matchedRecipientsCount++;
      }

      const notifTitle = isSkillMatch
        ? `Job Skill Match (${roundedMatchPct}%): ${title}`
        : isEmployerPost
        ? 'New Employer Job Posted'
        : 'New Alumni Job Posting';

      const notifMessage = isSkillMatch
        ? isEmployerPost
          ? `${company} posted ${title} (${jobType} · ${location}) — ${roundedMatchPct}% skill match with your profile.`
          : `${user.firstName} ${user.lastName} shared ${title} at ${company} (${jobType} · ${location}) — ${roundedMatchPct}% skill match with your profile.`
        : isEmployerPost
        ? `${company} posted ${title} (${jobType} · ${location}). View details.`
        : `${user.firstName} ${user.lastName} shared ${title} at ${company} (${jobType} · ${location}). View details.`;

      await createNotificationsForRecipients({
        recipients: [recipient],
        type: 'job',
        category: 'job',
        title: notifTitle,
        message: notifMessage,
        eventKeyPrefix: `job_posted_${newJob._id}`,
        payload: {
          jobId: newJob._id,
          company,
          postedByRole: user.role,
          isSkillMatch,
          ...(isSkillMatch ? { matchPercentage: roundedMatchPct } : {}),
        },
        io,
      });

      if (isSkillMatch) {
        if (!recipient.openToWork) {
          console.log(`[JobEmail] Skipped ${recipient.email} (${recipientIdStr}) for job ${newJob._id}: ${roundedMatchPct}% match meets threshold but openToWork is false`);
          continue;
        }
        const normalizedEmail = String(recipient.email || '').trim().toLowerCase();
        if (!normalizedEmail || sentEmailAddresses.has(normalizedEmail)) continue;
        sentEmailAddresses.add(normalizedEmail);

        notificationPromises.push(
          sendJobRecommendationNotification(
            recipient,
            {
              _id: newJob._id,
              title,
              company,
              location,
              jobType,
              description,
              requiredSkills: normalizedRequiredSkills,
              salaryRange,
            },
            roundedMatchPct
          ).catch((err) => ({
            email: { success: false, recipient: normalizedEmail, error: err?.message || String(err) },
          }))
        );
      }
    }

    if (studentsToNotify.length > 0) {
      newJob.notifiedStudents = studentsToNotify;
      await newJob.save();
    }
    if (notificationPromises.length > 0) {
      const dispatchResults = await Promise.allSettled(notificationPromises);
      for (const resItem of dispatchResults) {
        const emailOutcome = resItem.status === 'fulfilled' ? resItem.value?.email : { success: false, error: resItem.reason };
        if (emailOutcome && !emailOutcome.success) {
          console.warn(`[JobEmail] Delivery failed for job ${newJob._id}${emailOutcome.recipient ? ` (${emailOutcome.recipient})` : ''}: ${emailOutcome.error}`);
        }
      }
    }
    try {
      await sendJobPostingConfirmation(user, newJob, matchedRecipientsCount);
    } catch (confirmErr) {
      console.warn('Job confirmation email skipped:', confirmErr.message);
    }

    await newJob.populate('postedBy', 'firstName lastName email profileUrl role universityName currentCompany');

    res.status(201).json({
      message: "Job posted successfully",
      job: newJob,
    });
  } catch (error) {
    console.error("Error creating job:", error);
    res.status(500).json({
      message: "Failed to create job",
      error: error.message,
    });
  }
});

// Get all jobs visible to the authenticated user (enforces Alumni same-institution rules & Employer visibility)
router.get("/jobs", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id).select('_id role universityName');
    if (!requester) {
      return res.status(404).json({ message: "User not found" });
    }

    const {
      page = 1,
      limit = 10,
      search,
      location,
      jobType,
      company,
      skills,
      mine,
    } = req.query;

    const query = mine === 'true'
      ? { postedBy: requester._id }
      : { $or: [{ isActive: true }, { postedBy: requester._id }] };

    if (search) {
      const searchCond = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { company: { $regex: search, $options: 'i' } },
      ];
      if (query.$or) {
        query.$and = [{ $or: query.$or }, { $or: searchCond }];
        delete query.$or;
      } else {
        query.$or = searchCond;
      }
    }

    if (location) query.location = { $regex: location, $options: 'i' };
    if (jobType) query.jobType = jobType;
    if (company) query.company = { $regex: company, $options: 'i' };
    if (skills) {
      const skillArray = skills.split(',').map(s => s.trim()).filter(Boolean);
      if (skillArray.length > 0) {
        query['requiredSkills.name'] = { $in: skillArray.map(s => new RegExp(s, 'i')) };
      }
    }

    const rawJobs = await Job.find(query)
      .populate('postedBy', 'firstName lastName email profileUrl role universityName currentCompany')
      .populate('applicants.user', 'firstName lastName email profileUrl role universityName skills')
      .sort({ createdAt: -1 });

    const reqUniNorm = normalizeUniversity(requester.universityName);
    const visibleJobs = rawJobs.filter((job) => {
      if (!job.postedBy) return false;
      const isOwner = String(job.postedBy._id) === String(requester._id);
      if (isOwner) return true;
      if (!job.isActive) return false;

      if (requester.role === 'alumni') {
        if (job.postedBy.role === 'employer') return true;
        if (job.postedBy.role === 'alumni') {
          return reqUniNorm !== '' && normalizeUniversity(job.postedBy.universityName) === reqUniNorm;
        }
        return false;
      }
      // Students and Employers see active Employer & Alumni jobs
      return job.postedBy.role === 'employer' || job.postedBy.role === 'alumni';
    });

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.max(1, parseInt(limit) || 10);
    const skip = (pageNum - 1) * limitNum;
    const totalJobs = visibleJobs.length;
    const pagedJobs = visibleJobs.slice(skip, skip + limitNum).map((job) => {
      const isOwner = String(job.postedBy._id) === String(requester._id);
      const myApp = (job.applicants || []).find(
        (a) => a.user && String(a.user._id || a.user) === String(requester._id)
      );
      const hasApplied = Boolean(myApp);
      const canApply =
        Boolean(job.isActive) &&
        !isOwner &&
        !hasApplied &&
        (requester.role === 'student' ||
          (requester.role === 'alumni' && job.postedBy.role === 'employer'));

      const obj = job.toObject();
      return {
        ...obj,
        applicantsCount: (job.applicants || []).length,
        applicants: isOwner ? obj.applicants : [],
        isOwner,
        hasApplied,
        applicationStatus: myApp?.status || null,
        canApply,
      };
    });

    res.json({
      jobs: pagedJobs,
      currentPage: pageNum,
      totalPages: Math.max(1, Math.ceil(totalJobs / limitNum)),
      totalJobs,
      hasNextPage: skip + pagedJobs.length < totalJobs,
      hasPrevPage: pageNum > 1,
    });
  } catch (error) {
    console.error("Error fetching jobs:", error);
    res.status(500).json({
      message: "Failed to fetch jobs",
      error: error.message,
    });
  }
});

// Get single job by ID (enforces role/institution visibility & protects applicant list)
router.get("/jobs/:id", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const requester = await User.findById(decoded.id).select('_id role universityName');
    if (!requester) {
      return res.status(404).json({ message: "User not found" });
    }

    const job = await Job.findById(req.params.id)
      .populate('postedBy', 'firstName lastName email profileUrl role universityName currentCompany')
      .populate('applicants.user', 'firstName lastName email profileUrl role universityName skills');

    if (!job || !job.postedBy) {
      return res.status(404).json({ message: "Job not found" });
    }

    const isOwner = String(job.postedBy._id) === String(requester._id);
    if (
      !isOwner &&
      requester.role === 'alumni' &&
      job.postedBy.role === 'alumni' &&
      normalizeUniversity(job.postedBy.universityName) !== normalizeUniversity(requester.universityName)
    ) {
      return res.status(403).json({
        message: "You cannot view job postings created by Alumni of other institutions",
      });
    }

    const myApp = (job.applicants || []).find(
      (a) => a.user && String(a.user._id || a.user) === String(requester._id)
    );
    const hasApplied = Boolean(myApp);
    const canApply =
      Boolean(job.isActive) &&
      !isOwner &&
      !hasApplied &&
      (requester.role === 'student' ||
        (requester.role === 'alumni' && job.postedBy.role === 'employer'));

    const obj = job.toObject();
    res.json({
      ...obj,
      applicantsCount: (job.applicants || []).length,
      applicants: isOwner ? obj.applicants : [],
      isOwner,
      hasApplied,
      applicationStatus: myApp?.status || null,
      canApply,
    });
  } catch (error) {
    console.error("Error fetching job:", error);
    res.status(500).json({
      message: "Failed to fetch job",
      error: error.message,
    });
  }
});

// Edit job posting details (Alumni & Employer owners only)
router.put("/jobs/:id", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    if (!['alumni', 'employer'].includes(user.role)) {
      return res.status(403).json({ message: "Only alumni and employers can edit jobs" });
    }

    const job = await Job.findOne({ _id: req.params.id, postedBy: user._id });
    if (!job) {
      return res.status(404).json({ message: "Job not found or you do not have permission to edit it" });
    }

    const updatableFields = [
      'title', 'description', 'company', 'location', 'jobType',
      'salaryRange', 'requiredSkills', 'requirements', 'responsibilities',
      'qualifications', 'experienceLevel', 'benefits', 'isActive',
    ];
    for (const field of updatableFields) {
      if (req.body[field] !== undefined) {
        job[field] = req.body[field];
      }
    }
    if (req.body.applicationDeadline !== undefined) {
      job.applicationDeadline = req.body.applicationDeadline ? new Date(req.body.applicationDeadline) : null;
    }

    await job.save();
    await job.populate('postedBy', 'firstName lastName email profileUrl role universityName currentCompany');

    res.json({ message: "Job updated successfully", job });
  } catch (error) {
    console.error("Error updating job:", error);
    res.status(500).json({
      message: "Failed to update job",
      error: error.message,
    });
  }
});

// Apply for a job (Students on Employer/Alumni jobs; Alumni ONLY on Employer jobs)
router.post("/jobs/:id/apply", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (!['student', 'alumni'].includes(user.role)) {
      return res.status(403).json({ message: "Only students and eligible alumni can apply for jobs" });
    }

    const job = await Job.findById(req.params.id).populate('postedBy', 'firstName lastName email role universityName');
    if (!job || !job.postedBy) {
      return res.status(404).json({ message: "Job not found" });
    }

    if (String(job.postedBy._id) === String(user._id)) {
      return res.status(400).json({ message: "You cannot apply to your own job posting" });
    }

    // Alumni may ONLY apply for Employer-posted jobs (never Alumni-posted jobs, connected or otherwise)
    if (user.role === 'alumni' && job.postedBy.role !== 'employer') {
      return res.status(403).json({
        message: "Alumni cannot apply for jobs posted by other Alumni. Alumni can only apply for jobs posted by Employers.",
      });
    }

    if (!job.isActive) {
      return res.status(400).json({ message: "This job is no longer active" });
    }

    const hasApplied = job.applicants.some(app => app.user && app.user.toString() === user._id.toString());
    if (hasApplied) {
      return res.status(400).json({ message: "You have already applied for this job" });
    }

    job.applicants.push({
      user: user._id,
      appliedAt: new Date(),
      status: 'applied',
    });
    await job.save();

    const io = req.app.get('io');

    // Notify job poster (Employer or Alumni)
    await createNotificationsForRecipients({
      recipients: [job.postedBy],
      type: 'job_application',
      category: 'job',
      title: 'New Job Application Received',
      message: `${user.firstName} ${user.lastName} applied for your job: ${job.title} at ${job.company}.`,
      eventKeyPrefix: `job_app_${job._id}_${user._id}`,
      payload: {
        jobId: job._id,
        applicantId: user._id,
        applicantName: `${user.firstName} ${user.lastName}`,
        applicantEmail: user.email,
        applicantRole: user.role,
      },
      io,
    });

    // Notify applicant with confirmation message
    await createNotificationsForRecipients({
      recipients: [user],
      type: 'job_application_submitted',
      category: 'job',
      title: 'Application Submitted',
      message: `You successfully applied for ${job.title} at ${job.company}.`,
      eventKeyPrefix: `job_app_confirm_${job._id}_${user._id}`,
      payload: {
        jobId: job._id,
        company: job.company,
      },
      io,
    });

    try {
      await sendJobApplicationNotification(job.postedBy, user, job);
    } catch (mailErr) {
      console.warn('Job application email skipped:', mailErr.message);
    }

    res.json({
      message: "Application submitted successfully",
    });
  } catch (error) {
    console.error("Error applying for job:", error);
    res.status(500).json({
      message: "Failed to apply for job",
      error: error.message,
    });
  }
});

// Update applicant status (Job owner: Employer or Alumni) & notify applicant
router.put("/jobs/:id/applicants/:applicantId/status", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const { status } = req.body || {};
    const validStatuses = new Set(['applied', 'reviewed', 'interviewed', 'rejected', 'hired']);
    if (!validStatuses.has(status)) {
      return res.status(400).json({ message: "Invalid application status" });
    }

    const job = await Job.findOne({ _id: req.params.id, postedBy: user._id });
    if (!job) {
      return res.status(404).json({ message: "Job not found or permission denied" });
    }

    const applicantEntry = job.applicants.find(
      (a) => String(a.user) === String(req.params.applicantId)
    );
    if (!applicantEntry) {
      return res.status(404).json({ message: "Applicant not found for this job" });
    }

    applicantEntry.status = status;
    await job.save();

    const statusLabelMap = {
      applied: 'Applied',
      reviewed: 'Shortlisted / Reviewed',
      interviewed: 'Shortlisted for Interview',
      rejected: 'Rejected',
      hired: 'Selected',
    };

    const applicantUser = await User.findById(req.params.applicantId).select('_id role universityName');
    if (applicantUser) {
      await createNotificationsForRecipients({
        recipients: [applicantUser],
        type: 'job_status_update',
        category: 'job',
        title: 'Application Status Update',
        message: `Your application for ${job.title} at ${job.company} is now ${statusLabelMap[status] || status}.`,
        eventKeyPrefix: `job_status_${job._id}_${applicantUser._id}_${status}`,
        payload: {
          jobId: job._id,
          company: job.company,
          status,
        },
        io: req.app.get('io'),
      });
    }

    res.json({ message: "Applicant status updated", status });
  } catch (error) {
    console.error("Error updating applicant status:", error);
    res.status(500).json({ message: "Failed to update applicant status", error: error.message });
  }
});

// Get jobs posted by current user (Alumni & Employer)
router.get("/my-jobs", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (!['alumni', 'employer'].includes(user.role)) {
      return res.status(403).json({ message: "Only alumni and employers can view posted jobs" });
    }

    const jobs = await Job.find({ postedBy: user._id })
      .populate('postedBy', 'firstName lastName email profileUrl role universityName currentCompany')
      .populate('applicants.user', 'firstName lastName email profileUrl role universityName skills')
      .sort({ createdAt: -1 });

    res.json({ jobs });
  } catch (error) {
    console.error("Error fetching user jobs:", error);
    res.status(500).json({
      message: "Failed to fetch your jobs",
      error: error.message,
    });
  }
});

// Send Message
router.post("/message", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "No token" });

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { recipientId, message } = req.body;
    
    // For now, just return success - full messaging system would need separate Message model
    res.json({ message: "Message sent successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
});

// Update openToWork status
router.put("/open-to-work", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const { openToWork } = req.body;

    if (typeof openToWork !== 'boolean') {
      return res.status(400).json({ message: "openToWork must be a boolean value" });
    }

    user.openToWork = openToWork;
    await user.save();

    res.json({
      message: `Open to work status ${openToWork ? 'enabled' : 'disabled'}`,
      openToWork: user.openToWork
    });

  } catch (error) {
    console.error("Error updating open to work status:", error);
    res.status(500).json({ 
      message: "Failed to update status",
      error: error.message 
    });
  }
});

// Update job status (Alumni only - for their own jobs)
router.put("/jobs/:id/status", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const { isActive } = req.body;

    const job = await Job.findOne({ 
      _id: req.params.id, 
      postedBy: user._id 
    });

    if (!job) {
      return res.status(404).json({ message: "Job not found or you don't have permission to edit it" });
    }

    job.isActive = isActive;
    await job.save();

    res.json({
      message: `Job ${isActive ? 'activated' : 'deactivated'} successfully`,
      job
    });

  } catch (error) {
    console.error("Error updating job status:", error);
    res.status(500).json({ 
      message: "Failed to update job status",
      error: error.message 
    });
  }
});

// Delete job (Alumni & Employer - for their own jobs)
router.delete("/jobs/:id", async (req, res) => {
  try {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) {
      return res.status(401).json({ message: "Authentication required" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id);
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Only alumni and employers can delete their own jobs
    if (!['alumni', 'employer'].includes(user.role)) {
      return res.status(403).json({ message: "Only alumni and employers can delete jobs" });
    }

    const job = await Job.findOne({ 
      _id: req.params.id, 
      postedBy: user._id 
    });

    if (!job) {
      return res.status(404).json({ message: "Job not found or you don't have permission to delete it" });
    }

    // Check if there are any applications
    const hasApplications = job.applicants && job.applicants.length > 0;
    
    if (hasApplications) {
      // If there are applications, ask for confirmation or just deactivate instead
      const { forceDelete } = req.body;
      
      if (!forceDelete) {
        return res.status(400).json({ 
          message: "This job has applications. Are you sure you want to delete it?",
          applicationsCount: job.applicants.length,
          requiresConfirmation: true
        });
      }
    }

    // Delete the job
    await Job.findByIdAndDelete(req.params.id);

    // Also remove related notifications
    await Notification.deleteMany({
      'payload.jobId': req.params.id
    });

    res.json({
      message: "Job deleted successfully"
    });

  } catch (error) {
    console.error("Error deleting job:", error);
    res.status(500).json({ 
      message: "Failed to delete job",
      error: error.message 
    });
  }
});

module.exports = router;
