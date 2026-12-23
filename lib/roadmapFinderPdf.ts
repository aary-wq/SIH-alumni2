import type { RoadmapData, RoadmapResource } from "./roadmapFinderTypes";

const PAGE_WIDTH = 595.28; // A4 portrait points
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 44;
const TOP_MARGIN = 52;
const BOTTOM_MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

interface LinkAnnotation {
  rect: [number, number, number, number];
  url: string;
}

interface PageBuffer {
  ops: string[];
  links: LinkAnnotation[];
}

function toPdfAscii(input: string): string {
  return String(input || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2192/g, "->")
    .replace(/\u2022/g, "*")
    .replace(/\u00A0/g, " ")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapePdfLiteral(str: string): string {
  return str.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function estimateCharWidth(fontSize: number, bold: boolean): number {
  return fontSize * (bold ? 0.56 : 0.52);
}

function wrapText(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const clean = toPdfAscii(text);
  if (!clean) return [];
  const avgChar = estimateCharWidth(fontSize, bold);
  const maxChars = Math.max(20, Math.floor(maxWidth / avgChar));

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          lines.push(word.slice(i, i + maxChars));
        }
      }
      continue;
    }

    if (current.length + 1 + word.length <= maxChars) {
      current += " " + word;
    } else {
      lines.push(current);
      if (word.length <= maxChars) {
        current = word;
      } else {
        current = "";
        for (let i = 0; i < word.length; i += maxChars) {
          const chunk = word.slice(i, i + maxChars);
          if (chunk.length === maxChars) lines.push(chunk);
          else current = chunk;
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

class SimplePdfDocument {
  private pages: PageBuffer[] = [];
  private cursorY = TOP_MARGIN;

  constructor() {
    this.addPage();
  }

  private currentPage(): PageBuffer {
    return this.pages[this.pages.length - 1];
  }

  addPage() {
    this.pages.push({ ops: [], links: [] });
    this.cursorY = TOP_MARGIN;
  }

  ensureSpace(requiredHeight: number) {
    if (this.cursorY + requiredHeight > PAGE_HEIGHT - BOTTOM_MARGIN) {
      this.addPage();
    }
  }

  addGap(pts = 8) {
    this.cursorY += pts;
  }

  drawSectionHeader(title: string) {
    this.ensureSpace(34);
    this.addGap(8);
    const yTop = PAGE_HEIGHT - this.cursorY;
    const boxHeight = 22;
    this.currentPage().ops.push(
      `0.94 0.96 0.99 rg ${MARGIN_X} ${yTop - boxHeight} ${CONTENT_WIDTH} ${boxHeight} re f`,
      `0.15 0.39 0.92 RG 2 w ${MARGIN_X} ${yTop - boxHeight} m ${MARGIN_X} ${yTop} l S`,
      `0.09 0.14 0.25 rg`
    );
    this.drawLineAt(title, MARGIN_X + 10, this.cursorY + 15, 12, true);
    this.cursorY += boxHeight + 8;
  }

  drawSubHeader(title: string, colorRgb = "0.12 0.18 0.32") {
    this.ensureSpace(22);
    this.currentPage().ops.push(`${colorRgb} rg`);
    this.drawWrapped(title, { x: MARGIN_X, fontSize: 10.5, bold: true, lineHeight: 14 });
    this.currentPage().ops.push("0.15 0.18 0.24 rg");
  }

  private drawLineAt(text: string, x: number, yFromTop: number, fontSize: number, bold: boolean) {
    const pdfY = PAGE_HEIGHT - yFromTop;
    const fontRef = bold ? "/F2" : "/F1";
    this.currentPage().ops.push(
      `BT ${fontRef} ${fontSize} Tf ${x.toFixed(2)} ${pdfY.toFixed(2)} Td (${escapePdfLiteral(
        toPdfAscii(text)
      )}) Tj ET`
    );
  }

  drawWrapped(
    text: string,
    opts?: {
      x?: number;
      maxWidth?: number;
      fontSize?: number;
      bold?: boolean;
      lineHeight?: number;
      colorRgb?: string;
    }
  ) {
    const x = opts?.x ?? MARGIN_X;
    const maxWidth = opts?.maxWidth ?? CONTENT_WIDTH - (x - MARGIN_X);
    const fontSize = opts?.fontSize ?? 9.5;
    const bold = opts?.bold ?? false;
    const lineHeight = opts?.lineHeight ?? Math.round(fontSize * 1.42);
    const lines = wrapText(text, maxWidth, fontSize, bold);

    if (opts?.colorRgb) {
      this.currentPage().ops.push(`${opts.colorRgb} rg`);
    }
    for (const line of lines) {
      this.ensureSpace(lineHeight + 2);
      this.drawLineAt(line, x, this.cursorY + fontSize, fontSize, bold);
      this.cursorY += lineHeight;
    }
    if (opts?.colorRgb) {
      this.currentPage().ops.push("0.15 0.18 0.24 rg");
    }
  }

  drawBullet(text: string, indent = 12, fontSize = 9.3) {
    const bulletX = MARGIN_X + indent;
    const textX = bulletX + 10;
    const maxWidth = CONTENT_WIDTH - indent - 12;
    const lines = wrapText(text, maxWidth, fontSize, false);
    const lineHeight = Math.round(fontSize * 1.42);

    this.currentPage().ops.push("0.15 0.18 0.24 rg");
    lines.forEach((line, idx) => {
      this.ensureSpace(lineHeight + 2);
      if (idx === 0) {
        this.drawLineAt("*", bulletX, this.cursorY + fontSize, fontSize, true);
      }
      this.drawLineAt(line, textX, this.cursorY + fontSize, fontSize, false);
      this.cursorY += lineHeight;
    });
  }

  drawClickableLink(label: string, url: string, indent = 12) {
    const x = MARGIN_X + indent;
    const maxWidth = CONTENT_WIDTH - indent;
    const fontSize = 8.8;
    const lineHeight = 13;
    const displayLines = wrapText(label, maxWidth, fontSize, false);

    this.currentPage().ops.push("0.11 0.36 0.85 rg");
    displayLines.forEach((line) => {
      this.ensureSpace(lineHeight + 2);
      const yFromTop = this.cursorY;
      this.drawLineAt(line, x, yFromTop + fontSize, fontSize, false);
      const approxWidth = Math.min(maxWidth, Math.max(40, line.length * estimateCharWidth(fontSize, false)));
      const yBottomPdf = PAGE_HEIGHT - (yFromTop + lineHeight);
      const yTopPdf = PAGE_HEIGHT - yFromTop;
      this.currentPage().links.push({
        rect: [x, yBottomPdf, x + approxWidth, yTopPdf],
        url,
      });
      this.cursorY += lineHeight;
    });
    this.currentPage().ops.push("0.15 0.18 0.24 rg");
  }

  toUint8Array(): Uint8Array {
    // Append footer page numbers on every page
    const totalPages = this.pages.length;
    this.pages.forEach((page, idx) => {
      const footerText = `GradNet AI Roadmap Finder  |  Page ${idx + 1} of ${totalPages}`;
      page.ops.push("0.45 0.50 0.58 rg");
      const pdfY = 24;
      page.ops.push(
        `BT /F1 8.5 Tf ${MARGIN_X.toFixed(2)} ${pdfY.toFixed(2)} Td (${escapePdfLiteral(
          footerText
        )}) Tj ET`
      );
    });

    const objects: string[] = [];
    const pushObj = (body: string): number => {
      objects.push(body);
      return objects.length;
    };

    const catalogId = pushObj("");
    const pagesId = pushObj("");
    const fontRegularId = pushObj(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    );
    const fontBoldId = pushObj(
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    );

    const pageIds: number[] = [];

    for (const page of this.pages) {
      const streamData = page.ops.join("\n");
      const contentId = pushObj(
        `<< /Length ${streamData.length} >>\nstream\n${streamData}\nendstream`
      );

      const annotIds: number[] = [];
      for (const link of page.links) {
        const safeUri = link.url.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
        const annotId = pushObj(
          `<< /Type /Annot /Subtype /Link /Rect [${link.rect.map((n) => n.toFixed(2)).join(" ")}] /Border [0 0 0] /A << /S /URI /URI (${safeUri}) >> >>`
        );
        annotIds.push(annotId);
      }

      const annotsEntry =
        annotIds.length > 0 ? `/Annots [${annotIds.map((id) => `${id} 0 R`).join(" ")}]` : "";
      const pageId = pushObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R ${annotsEntry} >>`
      );
      pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds
      .map((id) => `${id} 0 R`)
      .join(" ")}] >>`;

    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [0];
    objects.forEach((body, idx) => {
      offsets.push(pdf.length);
      pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
    });

    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += "0000000000 65535 f \n";
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i++) {
      bytes[i] = pdf.charCodeAt(i) & 0xff;
    }
    return bytes;
  }
}

function formatResourceList(
  doc: SimplePdfDocument,
  heading: string,
  items: RoadmapResource[]
) {
  if (items.length === 0) return;
  doc.drawWrapped(heading, { x: MARGIN_X + 10, fontSize: 9.2, bold: true });
  for (const res of items) {
    doc.drawBullet(`${res.title} (${res.platform}): ${res.description}`, 18, 8.8);
    doc.drawClickableLink(res.url, res.url, 28);
  }
}

export function buildRoadmapPdfBytes(
  roadmap: RoadmapData,
  notices: string[] = []
): Uint8Array {
  const doc = new SimplePdfDocument();

  // 1. Title & Overview Metadata
  doc.drawWrapped(`GradNet Personalized Learning Roadmap: ${roadmap.interpretedTarget}`, {
    fontSize: 16,
    bold: true,
    lineHeight: 22,
    colorRgb: "0.09 0.24 0.56",
  });
  doc.addGap(4);
  doc.drawWrapped(
    `Target Skill / Role: ${roadmap.interpretedTarget}${
      roadmap.abbreviationExpandedFrom ? ` (from "${roadmap.abbreviationExpandedFrom}")` : ""
    }`,
    { fontSize: 10, bold: true }
  );
  doc.drawWrapped(
    `Target Company: ${roadmap.isCompanySpecific ? roadmap.targetCompany : "General Preparation"}`,
    { fontSize: 10, bold: true }
  );
  doc.drawWrapped(
    `Preparation Duration: ${roadmap.durationSummary.requestedLabel} (${roadmap.durationSummary.scheduledWeeks} weeks / ${roadmap.durationSummary.totalDays} days${
      roadmap.durationSummary.totalAllocatedHours
        ? ` / ${roadmap.durationSummary.totalAllocatedHours} total study hrs`
        : ""
    })`,
    { fontSize: 10, bold: true }
  );
  if (roadmap.durationSummary.pacingNote) {
    doc.drawWrapped(`Pacing Note: ${roadmap.durationSummary.pacingNote}`, { fontSize: 9.2 });
  }
  for (const note of notices) {
    doc.drawWrapped(`Notice: ${note}`, { fontSize: 9, colorRgb: "0.65 0.35 0.05" });
  }

  // Overall Strategy
  doc.drawSectionHeader("Roadmap Overview & Strategy");
  if (roadmap.interpretedSkills && roadmap.interpretedSkills.length > 1) {
    doc.drawWrapped(
      `Skills Covered in Integrated Plan: ${roadmap.interpretedSkills.join(", ")}`,
      { fontSize: 9.5, bold: true }
    );
    doc.addGap(3);
  }
  doc.drawWrapped(roadmap.overview.overallStrategy, { fontSize: 9.5 });
  if (roadmap.overview.keyFocusAreas.length > 0) {
    doc.addGap(4);
    doc.drawSubHeader("Key Focus Areas");
    for (const area of roadmap.overview.keyFocusAreas) {
      doc.drawBullet(area);
    }
  }
  if (roadmap.overview.skillAllocations && roadmap.overview.skillAllocations.length > 0) {
    doc.addGap(4);
    doc.drawSubHeader("Time Allocation Across Skills");
    for (const alloc of roadmap.overview.skillAllocations) {
      doc.drawBullet(`${alloc.skillName} (${alloc.timeShareLabel}): ${alloc.focusSummary}`);
    }
  }
  if (roadmap.overview.integratedProjects && roadmap.overview.integratedProjects.length > 0) {
    doc.addGap(4);
    doc.drawSubHeader("Integrated Multi-Skill Projects");
    for (const proj of roadmap.overview.integratedProjects) {
      doc.drawBullet(
        `${proj.title} [${proj.skillsCombined.join(" + ")}] (${proj.targetWeek}): ${proj.description}`
      );
    }
  }

  // 5. Existing Knowledge Summary
  doc.drawSectionHeader("Existing Knowledge Analysis");
  doc.drawWrapped(roadmap.existingKnowledgeAnalysis.summary, { fontSize: 9.5 });
  const ekPairs: Array<[string, string[]]> = [
    ["Already Mastered", roadmap.existingKnowledgeAnalysis.masteredTopics],
    ["Partially Understood (Needs Reinforcement)", roadmap.existingKnowledgeAnalysis.partialTopics],
    ["Areas Needing Revision", roadmap.existingKnowledgeAnalysis.revisionTopics],
    ["Unstudied Topics", roadmap.existingKnowledgeAnalysis.unstudiedTopics],
    ["Missing Prerequisites", roadmap.existingKnowledgeAnalysis.missingPrerequisites],
  ];
  for (const [label, list] of ekPairs) {
    if (list.length > 0) {
      doc.addGap(3);
      doc.drawWrapped(`${label}: ${list.join(", ")}`, { fontSize: 9.2 });
    }
  }

  // 6-13. Month-Wise & Week-Wise Schedule + Resources
  doc.drawSectionHeader("Month-Wise & Week-Wise Roadmap");
  for (const month of roadmap.months) {
    doc.ensureSpace(45);
    doc.addGap(4);
    doc.drawSubHeader(
      `Month ${month.monthNumber}: ${month.monthTitle}`,
      "0.11 0.30 0.65"
    );
    doc.drawWrapped(`Objective: ${month.monthObjective}`, { fontSize: 9.2 });
    doc.addGap(4);

    for (const week of month.weeks) {
      doc.ensureSpace(48);
      doc.drawSubHeader(
        `${week.weekLabel} (${week.estimatedDuration}${
          week.totalStudyHours ? ` - Total: ${week.totalStudyHours} hrs` : ""
        })`,
        "0.15 0.22 0.35"
      );

      for (const topic of week.topics) {
        const skillTag = topic.skillFocus ? ` (${topic.skillFocus})` : "";
        const hrsTag = topic.studyHours ? `${topic.studyHours} hrs` : topic.estimatedTime;
        const rationale = topic.priorityRationale ? ` [Why: ${topic.priorityRationale}]` : "";
        doc.drawBullet(
          `[${topic.priority}]${skillTag} ${topic.title} (${hrsTag}): ${topic.concepts.join(", ")}${rationale}`,
          10,
          9.2
        );
      }

      if (week.practiceTargets.length > 0) {
        doc.drawWrapped("Practice Targets:", { x: MARGIN_X + 10, fontSize: 9.2, bold: true });
        for (const p of week.practiceTargets) {
          doc.drawBullet(p, 18, 9);
        }
      }

      if (week.completionGoals.length > 0) {
        doc.drawWrapped("Weekly Completion Goals:", {
          x: MARGIN_X + 10,
          fontSize: 9.2,
          bold: true,
        });
        for (const g of week.completionGoals) {
          doc.drawBullet(g, 18, 9);
        }
      }

      const videos = week.resources.filter((r) => r.type === "video");
      const practice = week.resources.filter((r) => r.type === "practice");
      const reading = week.resources.filter((r) => r.type === "reading");
      formatResourceList(doc, "Video Tutorials & Playlists:", videos);
      formatResourceList(doc, "Practice Resources:", practice);
      formatResourceList(doc, "Reading Materials:", reading);

      doc.addGap(6);
    }
  }

  // 14-15. Company-Specific Insights & Grounding Sources
  if (roadmap.isCompanySpecific && roadmap.companyInsights) {
    const ci = roadmap.companyInsights;
    doc.drawSectionHeader(`Company-Specific Preparation - ${ci.companyName}`);
    if (ci.supportedCompanySkills && ci.supportedCompanySkills.length > 0) {
      doc.drawWrapped(
        `Company-Researched Skills (${ci.companyName}): ${ci.supportedCompanySkills.join(", ")}`,
        { fontSize: 9.2, bold: true }
      );
    }
    if (ci.generalFallbackSkills && ci.generalFallbackSkills.length > 0) {
      doc.drawWrapped(
        `General Industry Prep Skills: ${ci.generalFallbackSkills.join(", ")}`,
        { fontSize: 9.2, bold: true }
      );
    }
    if (ci.officialGuidanceSummary) {
      doc.drawSubHeader("Official Company Guidance Summary");
      doc.drawWrapped(ci.officialGuidanceSummary, { fontSize: 9.2 });
      doc.addGap(2);
    }
    if (ci.deprioritizedOrAvoidedTopics && ci.deprioritizedOrAvoidedTopics.length > 0) {
      doc.drawSubHeader("Topics Deprioritized or Advised to Avoid per Company Guidance");
      for (const dt of ci.deprioritizedOrAvoidedTopics) doc.drawBullet(dt);
      doc.addGap(2);
    }
    if (ci.limitationNote) {
      doc.drawWrapped(`Research Limitation Note: ${ci.limitationNote}`, {
        fontSize: 9.2,
        colorRgb: "0.65 0.35 0.05",
      });
      doc.addGap(3);
    }
    doc.drawWrapped(ci.officialVsCandidateDistinction, { fontSize: 9.2 });
    doc.drawWrapped(`Note: ${ci.adaptabilityDisclaimer}`, { fontSize: 8.8 });
    doc.addGap(4);

    const insightLists: Array<[string, string[]]> = [
      ["Frequently Reported Technical Topics", ci.frequentlyReportedTopics],
      ["Commonly Reported Coding Assessment Patterns", ci.codingAssessmentPatterns],
      ["Relevant Data Structures & Core Areas", ci.relevantDsaAndCoreAreas],
      ["Preparation Strategies for Coding Rounds", ci.codingRoundStrategies],
      ["Important Areas to Revise", ci.importantAreasToRevise],
      ["Time-Management Recommendations", ci.timeManagementRecommendations],
      ["Additional Interview Suggestions", ci.interviewSuggestions],
    ];
    for (const [heading, items] of insightLists) {
      if (items.length > 0) {
        doc.drawSubHeader(heading);
        for (const item of items) doc.drawBullet(item);
        doc.addGap(2);
      }
    }

    if (ci.sources.length > 0) {
      doc.drawSubHeader("Supporting Source References & Links");
      for (const src of ci.sources) {
        doc.drawBullet(`${src.title} [${src.sourceType}]`, 10, 9);
        doc.drawClickableLink(src.url, src.url, 20);
      }
    }
  }

  // 16. Final Preparation Strategy
  doc.drawSectionHeader("Final Preparation Strategy");
  const fp = roadmap.finalPreparationStrategy;
  const strategyGroups: Array<[string, string[]]> = [
    ["Revision Strategy", fp.revisionStrategy],
    ["Mock Assessment Schedule", fp.mockAssessmentSchedule],
    ["Weak-Area Improvement Strategy", fp.weakAreaImprovementStrategy],
    ["Final Preparation Recommendations", fp.finalRecommendations],
  ];
  for (const [heading, items] of strategyGroups) {
    if (items.length > 0) {
      doc.drawSubHeader(heading);
      for (const item of items) doc.drawBullet(item);
      doc.addGap(2);
    }
  }

  return doc.toUint8Array();
}

export function downloadRoadmapPdf(roadmap: RoadmapData, notices: string[] = []) {
  const bytes = buildRoadmapPdfBytes(roadmap, notices);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const blobUrl = URL.createObjectURL(blob);

  const safeSkill = roadmap.interpretedTarget
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const safeCompany = (roadmap.isCompanySpecific ? roadmap.targetCompany : "general")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = `gradnet-roadmap-${safeSkill || "learning"}-${safeCompany || "general"}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
}
