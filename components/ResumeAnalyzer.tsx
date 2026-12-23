"use client";

import { useRef, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  AlertCircle,
  Briefcase,
  Building2,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import type { ResumeAnalysisResult } from "@/lib/resumeAnalyzerTypes";
import ResumeAnalyzerResults from "@/components/ResumeAnalyzerResults";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB

const SUGGESTED_ROLES = [
  "Software Developer",
  "Data Engineer",
  "Frontend Developer",
  "Backend Developer",
  "Full Stack Developer",
  "Data Analyst",
];

type InputMode = "role" | "job_description";

export default function ResumeAnalyzer() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [analysisMode, setAnalysisMode] = useState<InputMode>("role");
  const [targetRole, setTargetRole] = useState("");
  const [targetCompany, setTargetCompany] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{
    message: string;
    retryable?: boolean;
  } | null>(null);
  const [result, setResult] = useState<ResumeAnalysisResult | null>(null);

  const validateAndAttachPdf = async (file: File | undefined | null) => {
    setError(null);
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith(".pdf")) {
      setSelectedFile(null);
      setError({
        message:
          "Unsupported file format. Only PDF (.pdf) resume files are accepted; DOC, DOCX, TXT, and images are not allowed.",
        retryable: false,
      });
      return;
    }

    if (file.size === 0) {
      setSelectedFile(null);
      setError({
        message: "The uploaded PDF file is empty. Please upload a valid resume PDF.",
        retryable: false,
      });
      return;
    }

    if (file.size > MAX_PDF_BYTES) {
      setSelectedFile(null);
      setError({
        message: "Resume PDF exceeds the 10 MB limit. Please upload a smaller PDF file.",
        retryable: false,
      });
      return;
    }

    // Verify actual %PDF- binary magic header on the client before upload
    try {
      const headBuf = await file.slice(0, 16).arrayBuffer();
      const headText = new TextDecoder("latin1").decode(headBuf);
      if (!headText.includes("%PDF-")) {
        setSelectedFile(null);
        setError({
          message:
            "Invalid file content. The selected file does not appear to be a genuine PDF document.",
          retryable: false,
        });
        return;
      }
    } catch {
      // Allow backend deep verification to handle unexpected FileReader edge cases
    }

    setSelectedFile(file);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    await validateAndAttachPdf(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    await validateAndAttachPdf(file);
  };

  const handleClearFile = () => {
    setSelectedFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;

    setError(null);

    if (!selectedFile) {
      setError({
        message: "Please upload your resume in PDF format before clicking Analyze Resume.",
        retryable: false,
      });
      return;
    }

    if (analysisMode === "role" && targetRole.trim().length < 2) {
      setError({
        message: "Please enter a valid Target Role (e.g., Software Developer or Data Engineer).",
        retryable: false,
      });
      return;
    }

    if (analysisMode === "job_description" && jobDescription.trim().length < 30) {
      setError({
        message:
          "Please paste a valid, complete job description (at least 30 characters containing skills or responsibilities).",
        retryable: false,
      });
      return;
    }

    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    if (!token) {
      setError({
        message: "Authentication required. Please log in again.",
        retryable: false,
      });
      return;
    }

    const formData = new FormData();
    formData.append("resume", selectedFile);
    formData.append("analysisMode", analysisMode);
    if (analysisMode === "role") {
      formData.append("targetRole", targetRole.trim());
      formData.append("targetCompany", targetCompany.trim());
    } else {
      formData.append("jobDescription", jobDescription.trim());
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/ai/resume-analyzer/analyze`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.analysis) {
        const apiErr: any = new Error(
          data?.message || "Failed to analyze resume. Please check your inputs and try again."
        );
        apiErr.retryable =
          typeof data?.retryable === "boolean" ? data.retryable : res.status >= 500;
        throw apiErr;
      }

      setResult(data.analysis as ResumeAnalysisResult);
    } catch (err: any) {
      setError({
        message:
          err?.message ||
          "Unable to complete resume analysis right now. Please try again.",
        retryable: typeof err?.retryable === "boolean" ? err.retryable : true,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setResult(null);
    setError(null);
    setTargetRole("");
    setTargetCompany("");
    setJobDescription("");
    handleClearFile();
  };

  return (
    <div className="space-y-6">
      {/* Banner Header */}
      <Card className="border-primary/20 bg-gradient-to-r from-primary/5 via-background to-primary/5">
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-xl">
                <FileText className="h-5 w-5 text-primary" />
                AI Resume Analyzer
              </CardTitle>
              <CardDescription>
                Resume-first proficiency matching, company-specific role benchmarking, formatting &amp;
                ATS diagnostics, page-count advice, and line-by-line edits.
              </CardDescription>
            </div>
            {result && (
              <Button variant="outline" size="sm" onClick={handleReset} className="gap-1.5 self-start">
                <RotateCcw className="h-3.5 w-3.5" />
                Analyze Another Resume
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      {/* Input Configuration Card */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base">1. Choose Analysis Mode &amp; Upload PDF Resume</CardTitle>
          <CardDescription>
            Upload a text-based or scanned PDF resume (strictly PDF only; max 10 MB). Nothing is stored after analysis.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleAnalyze} className="space-y-6">
            {/* Analysis Mode Switcher */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setAnalysisMode("role");
                  setError(null);
                }}
                className={`p-3.5 rounded-xl border text-left transition-colors ${
                  analysisMode === "role"
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "hover:bg-muted/40"
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <Briefcase className="h-4 w-4 text-primary" />
                  Option A – Role-Based Analysis
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Enter a Target Role and optionally a Target Company for role or company-specific analysis.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAnalysisMode("job_description");
                  setError(null);
                }}
                className={`p-3.5 rounded-xl border text-left transition-colors ${
                  analysisMode === "job_description"
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "hover:bg-muted/40"
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <Sparkles className="h-4 w-4 text-primary" />
                  Option B – Job Description Match
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Paste a complete job description to score your resume directly against actual JD requirements.
                </p>
              </button>
            </div>

            {/* Option A Inputs */}
            {analysisMode === "role" ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="resume-target-role">
                      Target Role <span className="text-rose-500">*</span>
                    </Label>
                    <Input
                      id="resume-target-role"
                      placeholder="e.g., Software Developer, Data Engineer, Backend Developer"
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      disabled={loading}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="resume-target-company" className="flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                      Target Company (Optional)
                    </Label>
                    <Input
                      id="resume-target-company"
                      placeholder="e.g., Mastercard, Google, or leave blank for General"
                      value={targetCompany}
                      onChange={(e) => setTargetCompany(e.target.value)}
                      disabled={loading}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground mr-1">Popular roles:</span>
                  {SUGGESTED_ROLES.map((role) => (
                    <Badge
                      key={role}
                      variant="outline"
                      onClick={() => !loading && setTargetRole(role)}
                      className="cursor-pointer hover:bg-primary/10 text-xs font-normal"
                    >
                      {role}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              /* Option B Inputs */
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="resume-job-description">
                    Complete Job Description <span className="text-rose-500">*</span>
                  </Label>
                  <span className="text-xs text-muted-foreground">
                    {jobDescription.trim().length} / 15000 chars
                  </span>
                </div>
                <Textarea
                  id="resume-job-description"
                  rows={6}
                  placeholder="Paste the full job description including responsibilities, required technical skills, preferred skills, and qualifications..."
                  value={jobDescription}
                  onChange={(e) => setJobDescription(e.target.value)}
                  disabled={loading}
                  className="text-sm leading-relaxed"
                />
              </div>
            )}

            {/* Mandatory PDF Upload Zone */}
            <div className="space-y-2">
              <Label>
                Upload Resume PDF <span className="text-rose-500">*</span>
              </Label>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                  dragActive
                    ? "border-primary bg-primary/5"
                    : selectedFile
                    ? "border-emerald-300 bg-emerald-50/30 dark:border-emerald-800 dark:bg-emerald-950/20"
                    : "border-muted-foreground/25 hover:border-primary/50"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={handleFileChange}
                  disabled={loading}
                  className="hidden"
                  id="resume-pdf-upload"
                />

                {selectedFile ? (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-left">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-2.5 rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 shrink-0">
                        <FileUp className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{selectedFile.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {(selectedFile.size / 1024).toFixed(1)} KB · Valid PDF Ready
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={loading}
                      >
                        Replace PDF
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleClearFile}
                        disabled={loading}
                        className="text-rose-600 hover:text-rose-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <label
                    htmlFor="resume-pdf-upload"
                    className="cursor-pointer flex flex-col items-center gap-2"
                  >
                    <Upload className="h-8 w-8 text-muted-foreground" />
                    <p className="text-sm font-medium">
                      Click to upload or drag &amp; drop your resume PDF here
                    </p>
                    <p className="text-xs text-muted-foreground">
                      PDF (.pdf) format only · Max 10 MB · Scanned &amp; text resumes supported
                    </p>
                  </label>
                )}
              </div>
            </div>

            {/* Validation / Server Error Banner */}
            {error && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-200 text-sm">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error.message}</span>
                </div>
                {error.retryable && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleAnalyze()}
                    className="gap-1.5 shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </Button>
                )}
              </div>
            )}

            {/* Submit Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {analysisMode === "role" && targetCompany.trim()
                  ? `Will check "${targetCompany.trim()}" requirements for "${targetRole.trim() || "selected role"}" via Tavily + Gemini.`
                  : analysisMode === "job_description"
                  ? "Will evaluate strictly against the requirements in your Job Description."
                  : "Will evaluate against standard role expectations and resume quality."}
              </p>

              <Button type="submit" disabled={loading} className="gap-2 min-w-[170px]">
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Analyzing Resume...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Analyze Resume
                  </>
                )}
              </Button>
            </div>

            {loading && (
              <div className="p-3.5 rounded-lg border bg-muted/30 text-xs text-muted-foreground flex items-center gap-2.5">
                <Loader2 className="h-4 w-4 animate-spin text-primary shrink-0" />
                <span>
                  Validating PDF structure &amp; content, running company research (if applicable), and
                  generating complete proficiency, formatting, project, and sentence-level diagnostics...
                </span>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Results Dashboard */}
      {result && <ResumeAnalyzerResults analysis={result} />}
    </div>
  );
}
