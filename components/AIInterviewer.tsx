"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Briefcase,
  FileText,
  Sparkles,
  Loader2,
  AlertCircle,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Upload,
  Trash2,
  MessageSquare,
  ListChecks,
  Award,
  AlertTriangle,
  SkipForward,
  RefreshCw,
} from "lucide-react";

type InputMode = "role" | "job_description";
type AssessmentMode = "mcq" | "interview";
type Difficulty = "Beginner" | "Intermediate" | "Hard";
type Phase = "setup" | "mcq_active" | "mcq_report" | "interview_active" | "interview_report";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const INTERVIEW_STORAGE_KEY = "gradnet_ai_interviewer_state_v1";

const QUESTION_RANGES = [
  "5-10",
  "11-15",
  "16-20",
  "21-25",
  "26-30",
  "31-35",
  "36-40",
  "41-45",
  "46-50",
] as const;

interface McqQuestionClient {
  index: number;
  question: string;
  options: string[];
}

interface McqReportData {
  subjectLabel: string;
  inputType: InputMode;
  difficulty: Difficulty;
  reportModelUsed?: string;
  scoreSummary: {
    totalAttempted: number;
    correctCount: number;
    incorrectCount: number;
    percentage: number;
  };
  analysis: {
    strongAreas: string[];
    weakAreas: string[];
    commonMistakes: string[];
    mistakeAnalysis: { question: string; issue: string }[];
    recommendations: string[];
    overallSummary: string;
  };
  questionReview: {
    questionNumber: number;
    question: string;
    options: string[];
    selectedIndex: number;
    selectedAnswer: string;
    correctIndex: number;
    correctAnswer: string;
    explanation: string;
    isCorrect: boolean;
  }[];
}

interface InterviewEvaluationItem {
  turnNumber: number;
  topicCovered?: string | null;
  unknownType?: "none" | "entire_concept" | "specific_question";
  question: string;
  answer: string;
  skipped: boolean;
  score: number;
  technicalCorrectness: number;
  depthOfUnderstanding: number;
  problemSolving: number;
  communicationClarity: number;
  strengths: string;
  gaps: string;
  contradictionDetected: boolean;
  contradictionNote: string | null;
}

interface TranscriptTurn {
  turnNumber: number;
  isFollowUp: boolean;
  topicCovered?: string | null;
  unknownType?: "none" | "entire_concept" | "specific_question";
  question: string;
  answer: string;
  skipped: boolean;
  acknowledgement?: string;
}

interface InterviewFinalReportData {
  subjectLabel: string;
  inputType: InputMode;
  difficulty: Difficulty;
  hasResume: boolean;
  reportModelUsed?: string;
  overallScore: number;
  rubricScores: {
    technicalCorrectness: number;
    depthOfUnderstanding: number;
    problemSolving: number;
    communicationClarity: number;
  };
  totalQuestionsAsked: number;
  skippedCount: number;
  questionWiseEvaluation: InterviewEvaluationItem[];
  strongAreas: string[];
  weakAreas: string[];
  contradictionsOrUnclearStatements: string[];
  resumeObservations: string[] | null;
  improvementRecommendations: string[];
  topicsToStudyNext: string[];
  overallFeedback: string;
}

function getAuthHeaders(): Record<string, string> {
  const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export default function AIInterviewer() {
  // Setup state
  const [phase, setPhase] = useState<Phase>("setup");
  const [inputMode, setInputMode] = useState<InputMode>("role");
  const [assessmentMode, setAssessmentMode] = useState<AssessmentMode>("mcq");
  const [roleInput, setRoleInput] = useState("");
  const [jdInput, setJdInput] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>("Intermediate");
  const [questionRange, setQuestionRange] = useState<string>("5-10");

  // Optional resume state (for One-to-One Mock Interview)
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeData, setResumeData] = useState<{
    fileName: string;
    extractedText: string;
    wordCount: number;
  } | null>(null);

  // Loading & errors
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string>("Preparing assessment...");
  const [error, setError] = useState<string | null>(null);

  // MCQ state
  const [mcqSessionId, setMcqSessionId] = useState<string | null>(null);
  const [mcqSubjectLabel, setMcqSubjectLabel] = useState<string>("");
  const [mcqDifficulty, setMcqDifficulty] = useState<Difficulty>("Intermediate");
  const [mcqQuestions, setMcqQuestions] = useState<McqQuestionClient[]>([]);
  const [mcqCurrentIdx, setMcqCurrentIdx] = useState<number>(0);
  const [mcqAnswers, setMcqAnswers] = useState<Record<number, number>>({});
  const [mcqReport, setMcqReport] = useState<McqReportData | null>(null);
  const [quitConfirmOpen, setQuitConfirmOpen] = useState<boolean>(false);

  // One-to-One Interview state (stored in React state + sessionStorage recovery)
  const [interviewSubjectLabel, setInterviewSubjectLabel] = useState<string>("");
  const [interviewDifficulty, setInterviewDifficulty] = useState<Difficulty>("Intermediate");
  const [interviewHasResume, setInterviewHasResume] = useState<boolean>(false);
  const [interviewResumeText, setInterviewResumeText] = useState<string | null>(null);
  const [interviewResumeNotice, setInterviewResumeNotice] = useState<string | null>(null);
  const [plannedMainQuestions, setPlannedMainQuestions] = useState<number>(7);
  const [mainQuestionsAsked, setMainQuestionsAsked] = useState<number>(1);
  const [currentTurnNumber, setCurrentTurnNumber] = useState<number>(1);
  const [currentQuestionIsFollowUp, setCurrentQuestionIsFollowUp] = useState<boolean>(false);
  const [greetingText, setGreetingText] = useState<string>("");
  const [lastAcknowledgement, setLastAcknowledgement] = useState<string>("");
  const [currentQuestion, setCurrentQuestion] = useState<string>("");
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [evaluations, setEvaluations] = useState<InterviewEvaluationItem[]>([]);
  const [activeModelUsed, setActiveModelUsed] = useState<string>("");
  const [candidateAnswer, setCandidateAnswer] = useState<string>("");
  const [interviewReport, setInterviewReport] = useState<InterviewFinalReportData | null>(null);

  // Voice TTS & STT state
  const [autoSpeak, setAutoSpeak] = useState<boolean>(true);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [sttSupported, setSttSupported] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [interimText, setInterimText] = useState<string>("");

  const recognitionRef = useRef<any>(null);
  const finalizedTranscriptRef = useRef<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Detect SpeechRecognition support & restore active 1-on-1 interview from sessionStorage if refreshed
  useEffect(() => {
    if (typeof window === "undefined") return;
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    setSttSupported(Boolean(SpeechRec));

    try {
      const savedRaw = sessionStorage.getItem(INTERVIEW_STORAGE_KEY);
      if (savedRaw) {
        const saved = JSON.parse(savedRaw);
        if (saved && (saved.phase === "interview_active" || saved.phase === "interview_report")) {
          setPhase(saved.phase);
          setInputMode(saved.inputMode || "role");
          setRoleInput(saved.roleInput || "");
          setJdInput(saved.jdInput || "");
          setInterviewSubjectLabel(saved.interviewSubjectLabel || "");
          setInterviewDifficulty(saved.interviewDifficulty || "Intermediate");
          setInterviewHasResume(Boolean(saved.interviewHasResume));
          setInterviewResumeText(saved.interviewResumeText || null);
          setInterviewResumeNotice(saved.interviewResumeNotice || null);
          setPlannedMainQuestions(saved.plannedMainQuestions || 7);
          setMainQuestionsAsked(saved.mainQuestionsAsked || 1);
          setCurrentTurnNumber(saved.currentTurnNumber || 1);
          setCurrentQuestionIsFollowUp(Boolean(saved.currentQuestionIsFollowUp));
          setGreetingText(saved.greetingText || "");
          setLastAcknowledgement(saved.lastAcknowledgement || "");
          setCurrentQuestion(saved.currentQuestion || "");
          setTranscript(Array.isArray(saved.transcript) ? saved.transcript : []);
          setEvaluations(Array.isArray(saved.evaluations) ? saved.evaluations : []);
          setActiveModelUsed(saved.activeModelUsed || "");
          setInterviewReport(saved.interviewReport || null);
        }
      }
    } catch {
      // ignore corrupted sessionStorage
    }

    return () => {
      stopSpeechSynthesis();
      stopListening();
    };
  }, []);

  // Persist active 1-on-1 interview state to sessionStorage
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (phase === "interview_active" || phase === "interview_report") {
      try {
        sessionStorage.setItem(
          INTERVIEW_STORAGE_KEY,
          JSON.stringify({
            phase,
            inputMode,
            roleInput,
            jdInput,
            interviewSubjectLabel,
            interviewDifficulty,
            interviewHasResume,
            interviewResumeText,
            interviewResumeNotice,
            plannedMainQuestions,
            mainQuestionsAsked,
            currentTurnNumber,
            currentQuestionIsFollowUp,
            greetingText,
            lastAcknowledgement,
            currentQuestion,
            transcript,
            evaluations,
            activeModelUsed,
            interviewReport,
          })
        );
      } catch {
        // ignore storage quota errors
      }
    }
  }, [
    phase,
    inputMode,
    roleInput,
    jdInput,
    interviewSubjectLabel,
    interviewDifficulty,
    interviewHasResume,
    interviewResumeText,
    interviewResumeNotice,
    plannedMainQuestions,
    mainQuestionsAsked,
    currentTurnNumber,
    currentQuestionIsFollowUp,
    greetingText,
    lastAcknowledgement,
    currentQuestion,
    transcript,
    evaluations,
    activeModelUsed,
    interviewReport,
  ]);

  const stopSpeechSynthesis = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  };

  const speakText = (textToSpeak: string) => {
    if (!autoSpeak || typeof window === "undefined" || !("speechSynthesis" in window)) {
      setIsSpeaking(false);
      return;
    }
    const clean = textToSpeak.trim();
    if (!clean) {
      setIsSpeaking(false);
      return;
    }

    stopListening();
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices();
    const preferredVoice =
      voices.find((v) => /^en[-_](US|GB|IN)/i.test(v.lang) && !v.localService) ||
      voices.find((v) => /^en/i.test(v.lang));
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.lang = preferredVoice?.lang || "en-US";
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  };

  const stopListening = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore already stopped
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
    setInterimText("");
  };

  const startListening = () => {
    if (isSpeaking || loading) return;
    setMicError(null);
    const SpeechRec =
      typeof window !== "undefined" &&
      ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

    if (!SpeechRec) {
      setMicError(
        "Speech recognition is not supported in this browser. Please type your answer in the text box below."
      );
      return;
    }

    if (isListening) {
      stopListening();
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.lang = "en-US";
      recognition.continuous = true;
      recognition.interimResults = true;

      finalizedTranscriptRef.current = candidateAnswer ? candidateAnswer.trim() + " " : "";

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event: any) => {
        let finalChunk = "";
        let interimChunk = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i][0]?.transcript || "";
          if (event.results[i].isFinal) {
            finalChunk += piece + " ";
          } else {
            interimChunk += piece;
          }
        }
        if (finalChunk) {
          finalizedTranscriptRef.current = (finalizedTranscriptRef.current + finalChunk).replace(/\s+/g, " ").trimStart();
          setCandidateAnswer(finalizedTranscriptRef.current.trim());
        }
        setInterimText(interimChunk);
      };

      recognition.onerror = (event: any) => {
        const code = event?.error || "unknown";
        if (code === "not-allowed" || code === "service-not-allowed") {
          setMicError(
            "Microphone permission was denied. Enable mic access in browser settings or type your response below."
          );
        } else if (code === "audio-capture") {
          setMicError("No working microphone was detected. Please use the text box below to submit your answer.");
        } else if (code !== "aborted" && code !== "no-speech") {
          setMicError(`Speech recognition error (${code}). You can edit or type your answer directly below.`);
        }
        setIsListening(false);
        setInterimText("");
      };

      recognition.onend = () => {
        setIsListening(false);
        setInterimText("");
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setMicError("Could not start microphone recognition. Please type your answer below.");
      setIsListening(false);
    }
  };

  // Handle Optional Resume Upload
  const handleResumeChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResumeError(null);
    setResumeLoading(true);
    try {
      const form = new FormData();
      form.append("resume", file);
      const res = await fetch(`${API_BASE}/api/ai/interviewer/resume/parse`, {
        method: "POST",
        headers: getAuthHeaders(),
        body: form,
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "Invalid resume file.");
      }
      setResumeData(data.resume);
    } catch (err: any) {
      setResumeData(null);
      setResumeError(
        `${err?.message || "Uploaded file was not recognized as a valid resume."} It will be ignored — you can still start your interview normally.`
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
    } finally {
      setResumeLoading(false);
    }
  };

  const handleRemoveResume = () => {
    setResumeData(null);
    setResumeError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  // Start either MCQ or One-to-One Mock Interview
  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    const rawText = inputMode === "role" ? roleInput.trim() : jdInput.trim();
    if (inputMode === "role" && rawText.length < 1) {
      setError("Please enter a role, skill, technology, or subject to begin.");
      return;
    }
    if (inputMode === "job_description" && rawText.length < 30) {
      setError("Please enter a valid job description containing relevant roles, skills, or responsibilities.");
      return;
    }

    setLoading(true);
    try {
      if (assessmentMode === "mcq") {
        setLoadingMessage("Generating tailored MCQ assessment questions...");
        const res = await fetch(`${API_BASE}/api/ai/interviewer/mcq/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getAuthHeaders() },
          body: JSON.stringify({
            inputType: inputMode,
            inputText: rawText,
            ...(inputMode === "role" ? { difficulty } : {}),
            questionRange,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.message || "Failed to start MCQ assessment.");
        }
        setMcqSessionId(data.sessionId);
        setMcqSubjectLabel(data.subjectLabel || rawText);
        setMcqDifficulty(data.difficulty || difficulty);
        setMcqQuestions(data.questions || []);
        setMcqCurrentIdx(0);
        setMcqAnswers({});
        setMcqReport(null);
        setQuitConfirmOpen(false);
        setPhase("mcq_active");
      } else {
        setLoadingMessage("Starting your 1-on-1 mock interview session...");
        const res = await fetch(`${API_BASE}/api/ai/interviewer/interview/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getAuthHeaders() },
          body: JSON.stringify({
            inputType: inputMode,
            inputText: rawText,
            ...(inputMode === "role" ? { difficulty } : {}),
            resumeContext: resumeData ? resumeData.extractedText : null,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          throw new Error(data?.message || "Failed to start mock interview.");
        }
        setInterviewSubjectLabel(data.subjectLabel);
        setInterviewDifficulty(data.difficulty);
        setInterviewHasResume(Boolean(data.hasResume));
        setInterviewResumeText(data.hasResume ? data.resumeSummaryForSession || resumeData?.extractedText || null : null);
        setInterviewResumeNotice(data.resumeNotice || null);
        setPlannedMainQuestions(data.plannedMainQuestions || 7);
        setMainQuestionsAsked(1);
        setCurrentTurnNumber(1);
        setCurrentQuestionIsFollowUp(false);
        setGreetingText(data.greeting || "");
        setLastAcknowledgement("");
        setCurrentQuestion(data.firstQuestion);
        setTranscript([]);
        setEvaluations([]);
        setActiveModelUsed(data.modelUsed || "");
        setCandidateAnswer("");
        setMicError(null);
        setInterviewReport(null);
        setPhase("interview_active");

        speakText(`${data.greeting} ${data.firstQuestion}`);
      }
    } catch (err: any) {
      setError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // MCQ answer & submission
  const mcqAnsweredCount = useMemo(() => Object.keys(mcqAnswers).length, [mcqAnswers]);

  const handleSelectMcqOption = (questionIndex: number, optIdx: number) => {
    setMcqAnswers((prev) => ({ ...prev, [questionIndex]: optIdx }));
  };

  const handleSubmitMcq = async (isEarlyQuit = false) => {
    if (loading || !mcqSessionId) return;
    if (mcqAnsweredCount === 0) {
      if (isEarlyQuit) {
        setQuitConfirmOpen(false);
        setMcqSessionId(null);
        setMcqQuestions([]);
        setPhase("setup");
        return;
      }
      setError("Please answer at least one question before submitting.");
      return;
    }

    setError(null);
    setQuitConfirmOpen(false);
    setLoading(true);
    setLoadingMessage("Scoring attempted answers and preparing your diagnostic report...");

    try {
      const payloadAnswers = Object.entries(mcqAnswers).map(([k, v]) => ({
        index: Number(k),
        selectedIndex: Number(v),
      }));
      const res = await fetch(`${API_BASE}/api/ai/interviewer/mcq/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          sessionId: mcqSessionId,
          answers: payloadAnswers,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "Could not evaluate your assessment.");
      }
      setMcqReport(data.report);
      setMcqSessionId(null);
      setPhase("mcq_report");
    } catch (err: any) {
      setError(err?.message || "Submission failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // One-to-One Mock Interview Turn Submission
  const handleSubmitInterviewTurn = async (skip = false) => {
    if (loading || isSpeaking) return;
    stopListening();

    const finalText = candidateAnswer.trim();
    if (!skip && !finalText) {
      setError("Please speak or type your answer before submitting, or click Skip Question.");
      return;
    }

    setError(null);
    setLoading(true);
    setLoadingMessage("Evaluating your response and preparing the next interviewer question...");

    try {
      const rawSubject = inputMode === "role" ? roleInput.trim() : jdInput.trim();
      const res = await fetch(`${API_BASE}/api/ai/interviewer/interview/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          inputType: inputMode,
          inputText: rawSubject,
          difficulty: interviewDifficulty,
          hasResume: interviewHasResume,
          resumeContext: interviewHasResume ? interviewResumeText : null,
          transcript,
          evaluations,
          currentQuestion,
          currentTurnNumber,
          mainQuestionsAsked,
          plannedMainQuestions,
          answer: finalText,
          skipped: skip,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || "Failed to evaluate your answer.");
      }

      const updatedTranscript: TranscriptTurn[] = [
        ...transcript,
        {
          turnNumber: currentTurnNumber,
          isFollowUp: currentQuestionIsFollowUp,
          topicCovered: data.topicCovered || null,
          unknownType: data.evaluation?.unknownType || "none",
          question: currentQuestion,
          answer: skip ? "[Skipped]" : finalText,
          skipped: skip,
          acknowledgement: data.acknowledgement,
        },
      ];
      const updatedEvaluations: InterviewEvaluationItem[] = [...evaluations, data.evaluation];

      setTranscript(updatedTranscript);
      setEvaluations(updatedEvaluations);
      setActiveModelUsed(data.modelUsed || activeModelUsed);
      setCandidateAnswer("");
      finalizedTranscriptRef.current = "";

      if (data.interviewComplete) {
        setLastAcknowledgement(data.acknowledgement);
        speakText(data.acknowledgement);
        setLoadingMessage("Compiling your comprehensive final interview evaluation report...");

        const repRes = await fetch(`${API_BASE}/api/ai/interviewer/interview/report`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getAuthHeaders() },
          body: JSON.stringify({
            inputType: inputMode,
            inputText: rawSubject,
            subjectLabel: interviewSubjectLabel,
            difficulty: interviewDifficulty,
            hasResume: interviewHasResume,
            resumeContext: interviewHasResume ? interviewResumeText : null,
            evaluations: updatedEvaluations,
          }),
        });
        const repData = await repRes.json();
        if (!repRes.ok || !repData?.success) {
          throw new Error(repData?.message || "Failed to generate final interview report.");
        }
        setInterviewReport(repData.report);
        setPhase("interview_report");
      } else {
        setLastAcknowledgement(data.acknowledgement);
        setCurrentQuestion(data.nextQuestion);
        setCurrentQuestionIsFollowUp(Boolean(data.isFollowUp));
        setCurrentTurnNumber((n) => n + 1);
        setMainQuestionsAsked(data.nextMainQuestionsAsked || mainQuestionsAsked);

        speakText(`${data.acknowledgement} ${data.nextQuestion}`);
      }
    } catch (err: any) {
      setError(err?.message || "Interview request failed. Please retry your submission.");
    } finally {
      setLoading(false);
    }
  };

  const handleResetAll = () => {
    stopSpeechSynthesis();
    stopListening();
    if (typeof window !== "undefined") {
      sessionStorage.removeItem(INTERVIEW_STORAGE_KEY);
    }
    setPhase("setup");
    setError(null);
    setMcqSessionId(null);
    setMcqQuestions([]);
    setMcqAnswers({});
    setMcqReport(null);
    setQuitConfirmOpen(false);
    setInterviewReport(null);
    setInterviewResumeNotice(null);
    setTranscript([]);
    setEvaluations([]);
    setCandidateAnswer("");
    setGreetingText("");
    setLastAcknowledgement("");
    setCurrentQuestion("");
  };

  // =========================================================================
  // RENDER: PHASE 1 - SETUP
  // =========================================================================
  if (phase === "setup") {
    return (
      <div className="space-y-6">
        <Card className="border-primary/20 bg-gradient-to-r from-primary/5 via-background to-background">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-xl">
              <Mic className="h-5 w-5 text-primary" />
              AI Interviewer
            </CardTitle>
            <CardDescription>
              Practice with structured MCQ assessments or voice-enabled 1-on-1 mock interviews tailored to your role,
              skills, subject, or complete job description.
            </CardDescription>
          </CardHeader>
        </Card>

        <form onSubmit={handleStart} className="space-y-6">
          {/* Subject Input Option A vs Option B */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => {
                setInputMode("role");
                setError(null);
              }}
              className={`text-left p-5 rounded-xl border-2 transition-all ${
                inputMode === "role"
                  ? "border-primary bg-primary/5 shadow-sm"
                  : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Briefcase className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">Option A</p>
                    <h3 className="font-semibold text-base">Role / Skill / Subject</h3>
                  </div>
                </div>
                {inputMode === "role" && <Badge className="bg-primary text-white">Selected</Badge>}
              </div>
              <p className="text-sm text-muted-foreground">
                Enter any job role, programming language, technical domain, DSA, Mathematics, or Aptitude topic.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setInputMode("job_description");
                setError(null);
              }}
              className={`text-left p-5 rounded-xl border-2 transition-all ${
                inputMode === "job_description"
                  ? "border-primary bg-primary/5 shadow-sm"
                  : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <FileText className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary">Option B</p>
                    <h3 className="font-semibold text-base">Job Description</h3>
                  </div>
                </div>
                {inputMode === "job_description" && <Badge className="bg-primary text-white">Selected</Badge>}
              </div>
              <p className="text-sm text-muted-foreground">
                Paste a full job posting; difficulty and required skills are automatically inferred.
              </p>
            </button>
          </div>

          <Card>
            <CardContent className="p-6 space-y-5">
              {inputMode === "role" ? (
                <div className="space-y-2">
                  <Label htmlFor="ai-interviewer-role" className="text-sm font-medium">
                    Target Role, Skill, Technology, or Subject
                  </Label>
                  <Input
                    id="ai-interviewer-role"
                    value={roleInput}
                    onChange={(e) => setRoleInput(e.target.value)}
                    placeholder="e.g., Software Engineer, React, Node.js, Python, SQL, DSA, Mathematics, Aptitude and Logical Reasoning"
                    maxLength={200}
                    disabled={loading}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="ai-interviewer-jd" className="text-sm font-medium">
                      Complete Job Description
                    </Label>
                    <span className="text-xs text-muted-foreground">
                      {jdInput.length.toLocaleString()} / 15,000 characters
                    </span>
                  </div>
                  <Textarea
                    id="ai-interviewer-jd"
                    value={jdInput}
                    onChange={(e) => setJdInput(e.target.value)}
                    placeholder="Paste the complete job description including role title, required skills, and responsibilities..."
                    rows={7}
                    maxLength={15000}
                    disabled={loading}
                  />
                </div>
              )}

              {/* Assessment Mode Selection */}
              <div className="space-y-2 pt-1">
                <Label className="text-sm font-medium">Select Assessment Mode</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setAssessmentMode("mcq");
                      setError(null);
                    }}
                    className={`p-4 rounded-xl border-2 text-left transition-all ${
                      assessmentMode === "mcq"
                        ? "border-primary bg-primary/5"
                        : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-sm mb-1">
                      <ListChecks className="h-4 w-4 text-primary" />
                      1. MCQ-Based Assessment
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Interactive one-question-at-a-time test with timed-free navigation and independent diagnostic report.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAssessmentMode("interview");
                      setError(null);
                    }}
                    className={`p-4 rounded-xl border-2 text-left transition-all ${
                      assessmentMode === "interview"
                        ? "border-primary bg-primary/5"
                        : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-sm mb-1">
                      <MessageSquare className="h-4 w-4 text-primary" />
                      2. One-to-One Mock Interview
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Conversational human-style interview supporting live browser voice/text answers and dynamic follow-ups.
                    </p>
                  </button>
                </div>
              </div>

              {/* Manual Difficulty Level — Shown ONLY in Role/Skill mode */}
              {inputMode === "role" ? (
                <div className="space-y-2">
                  <Label className="text-sm font-medium">Difficulty Level</Label>
                  <div className="grid grid-cols-3 gap-2">
                    {(["Beginner", "Intermediate", "Hard"] as Difficulty[]).map((lvl) => (
                      <Button
                        key={lvl}
                        type="button"
                        variant={difficulty === lvl ? "default" : "outline"}
                        onClick={() => setDifficulty(lvl)}
                        disabled={loading}
                      >
                        {lvl}
                      </Button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-200">
                  Difficulty level will be automatically inferred from the pasted job description.
                </div>
              )}

              {/* MCQ Question Range Selector */}
              {assessmentMode === "mcq" && (
                <div className="space-y-2">
                  <Label className="text-sm font-medium">Number of Questions (Range)</Label>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {QUESTION_RANGES.map((rng) => (
                      <Button
                        key={rng}
                        type="button"
                        size="sm"
                        variant={questionRange === rng ? "default" : "outline"}
                        onClick={() => setQuestionRange(rng)}
                        disabled={loading}
                      >
                        {rng}
                      </Button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    The system randomly selects an exact question count within your chosen range.
                  </p>
                </div>
              )}

              {/* Optional Resume Upload — Shown ONLY in One-to-One Interview Mode */}
              {assessmentMode === "interview" && (
                <div className="space-y-2 p-4 rounded-xl border bg-gray-50/60 dark:bg-gray-900/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Label className="text-sm font-medium">
                        Upload Resume <span className="text-xs font-normal text-muted-foreground">(Optional — PDF or DOCX)</span>
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Skip uploading to take a pure role/JD interview, or upload your resume so genuinely relevant experience and projects can be explored naturally when helpful.
                      </p>
                    </div>
                    {resumeData && (
                      <Button type="button" variant="ghost" size="sm" onClick={handleRemoveResume} className="text-rose-600 gap-1">
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      onChange={handleResumeChange}
                      disabled={resumeLoading || loading}
                      className="hidden"
                      id="interviewer-resume-upload"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={resumeLoading || loading}
                      onClick={() => fileInputRef.current?.click()}
                      className="gap-2"
                    >
                      {resumeLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {resumeLoading ? "Validating Resume..." : resumeData ? "Replace Resume" : "Choose PDF / DOCX"}
                    </Button>

                    {resumeData && (
                      <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-200">
                        <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                        {resumeData.fileName} ({resumeData.wordCount} words parsed)
                      </Badge>
                    )}
                  </div>

                  {resumeError && (
                    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 text-xs">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{resumeError}</span>
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200 text-sm">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end">
                <Button type="submit" size="lg" disabled={loading || resumeLoading} className="gap-2">
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {loadingMessage}
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      {assessmentMode === "mcq" ? "Start MCQ Assessment" : "Start Interview"}
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      </div>
    );
  }

  // =========================================================================
  // RENDER: PHASE 2A - ACTIVE MCQ ASSESSMENT (1 question at a time, no answer key)
  // =========================================================================
  if (phase === "mcq_active") {
    const q = mcqQuestions[mcqCurrentIdx];
    const progressPct = mcqQuestions.length > 0 ? ((mcqCurrentIdx + 1) / mcqQuestions.length) * 100 : 0;
    const selectedOpt = mcqAnswers[q?.index];

    return (
      <div className="space-y-5">
        <Card>
          <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{mcqSubjectLabel}</Badge>
                <Badge className="bg-primary/10 text-primary border-primary/20">{mcqDifficulty}</Badge>
              </div>
              <p className="text-sm font-medium">
                Question {mcqCurrentIdx + 1} of {mcqQuestions.length}{" "}
                <span className="text-muted-foreground font-normal">
                  ({mcqAnsweredCount} answered)
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setQuitConfirmOpen(true)}
                disabled={loading}
                className="text-rose-600 border-rose-200 hover:bg-rose-50"
              >
                Quit Assessment
              </Button>
            </div>
          </CardContent>
          <div className="px-5 pb-4">
            <Progress value={progressPct} className="h-2" />
          </div>
        </Card>

        {interviewResumeNotice && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 text-xs">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{interviewResumeNotice}</span>
          </div>
        )}

        {quitConfirmOpen && (
          <Card className="border-amber-300 bg-amber-50/70 dark:bg-amber-950/30">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-sm">
                <p className="font-semibold">End assessment now?</p>
                <p className="text-muted-foreground text-xs">
                  {mcqAnsweredCount > 0
                    ? `Only your ${mcqAnsweredCount} answered question(s) will be scored and included in the final report.`
                    : "No questions have been answered yet. Quitting will return to setup."}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="outline" onClick={() => setQuitConfirmOpen(false)} disabled={loading}>
                  Resume
                </Button>
                <Button size="sm" variant="destructive" onClick={() => handleSubmitMcq(true)} disabled={loading}>
                  {mcqAnsweredCount > 0 ? "Finish & View Report" : "Return to Setup"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {q && (
          <Card>
            <CardContent className="p-6 space-y-5">
              <h3 className="text-base sm:text-lg font-semibold leading-relaxed">
                {q.index + 1}. {q.question}
              </h3>

              <div className="space-y-3">
                {q.options.map((optText, oIdx) => {
                  const active = selectedOpt === oIdx;
                  const letter = String.fromCharCode(65 + oIdx);
                  return (
                    <button
                      key={oIdx}
                      type="button"
                      onClick={() => handleSelectMcqOption(q.index, oIdx)}
                      disabled={loading}
                      className={`w-full text-left p-4 rounded-xl border-2 transition-all flex items-start gap-3 ${
                        active
                          ? "border-primary bg-primary/5 shadow-sm"
                          : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                          active ? "bg-primary text-white" : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200"
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="text-sm leading-relaxed pt-0.5">{optText}</span>
                    </button>
                  );
                })}
              </div>

              {error && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-rose-800 dark:text-rose-200 text-sm">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div className="flex-1 space-y-2">
                    <p>{error}</p>
                    {/expired|restart/i.test(error) && (
                      <Button size="sm" variant="outline" onClick={handleResetAll}>
                        Start New Assessment
                      </Button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMcqCurrentIdx((i) => Math.max(0, i - 1))}
                  disabled={mcqCurrentIdx === 0 || loading}
                  className="gap-1.5"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Previous
                </Button>

                {mcqCurrentIdx < mcqQuestions.length - 1 ? (
                  <Button
                    type="button"
                    onClick={() => setMcqCurrentIdx((i) => Math.min(mcqQuestions.length - 1, i + 1))}
                    disabled={loading}
                    className="gap-1.5"
                  >
                    Next
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={() => handleSubmitMcq(false)}
                    disabled={loading || mcqAnsweredCount === 0}
                    className="gap-2"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {loadingMessage}
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        Submit Assessment
                      </>
                    )}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER: PHASE 2B - MCQ FINAL REPORT
  // =========================================================================
  if (phase === "mcq_report" && mcqReport) {
    const { scoreSummary, analysis, questionReview } = mcqReport;
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <Badge variant="secondary">{mcqReport.subjectLabel}</Badge>
                  <Badge className="bg-primary/10 text-primary">{mcqReport.difficulty}</Badge>
                </div>
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <Award className="h-5 w-5 text-primary" />
                  MCQ Assessment Report
                </h2>
              </div>
              <Button variant="outline" onClick={handleResetAll} className="gap-1.5">
                <RotateCcw className="h-4 w-4" />
                New Assessment
              </Button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40">
                <p className="text-xs text-muted-foreground">Attempted Questions</p>
                <p className="text-2xl font-bold">{scoreSummary.totalAttempted}</p>
              </div>
              <div className="p-3.5 rounded-lg border bg-emerald-50/70 dark:bg-emerald-950/30">
                <p className="text-xs text-emerald-700 dark:text-emerald-300">Correct Answers</p>
                <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">
                  {scoreSummary.correctCount}
                </p>
              </div>
              <div className="p-3.5 rounded-lg border bg-rose-50/70 dark:bg-rose-950/30">
                <p className="text-xs text-rose-700 dark:text-rose-300">Incorrect Answers</p>
                <p className="text-2xl font-bold text-rose-700 dark:text-rose-300">
                  {scoreSummary.incorrectCount}
                </p>
              </div>
              <div className="p-3.5 rounded-lg border bg-primary/5">
                <p className="text-xs text-muted-foreground">Final Score</p>
                <p className="text-2xl font-bold text-primary">{scoreSummary.percentage}%</p>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-gray-700 dark:text-gray-300">{analysis.overallSummary}</p>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base text-emerald-700 dark:text-emerald-300">Strong Areas</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {analysis.strongAreas.length > 0 ? (
                <ul className="list-disc pl-5 space-y-1.5">
                  {analysis.strongAreas.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">No distinct strengths identified in the attempted items.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base text-rose-700 dark:text-rose-300">Weak Areas & Topics to Revise</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {analysis.weakAreas.length > 0 ? (
                <ul className="list-disc pl-5 space-y-1.5">
                  {analysis.weakAreas.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">Great consistency—no major weak areas detected.</p>
              )}
            </CardContent>
          </Card>
        </div>

        {(analysis.mistakeAnalysis.length > 0 || analysis.commonMistakes.length > 0 || analysis.recommendations.length > 0) && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Mistake Breakdown & Improvement Recommendations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {analysis.commonMistakes.length > 0 && (
                <div>
                  <p className="font-semibold mb-1.5">Common Mistake Patterns</p>
                  <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
                    {analysis.commonMistakes.map((m, idx) => (
                      <li key={idx}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}

              {analysis.mistakeAnalysis.length > 0 && (
                <div className="space-y-2">
                  <p className="font-semibold">Specific Mistake Explanations</p>
                  {analysis.mistakeAnalysis.map((ma, idx) => (
                    <div key={idx} className="p-3 rounded-lg border bg-gray-50/70 dark:bg-gray-900/40">
                      <p className="font-medium text-xs mb-1">{ma.question}</p>
                      <p className="text-xs text-muted-foreground">{ma.issue}</p>
                    </div>
                  ))}
                </div>
              )}

              {analysis.recommendations.length > 0 && (
                <div>
                  <p className="font-semibold mb-1.5">Recommended Next Steps</p>
                  <ul className="list-disc pl-5 space-y-1">
                    {analysis.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Attempted Questions Review</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {questionReview.map((item) => (
              <div
                key={item.questionNumber}
                className={`p-4 rounded-xl border ${
                  item.isCorrect
                    ? "border-emerald-200 bg-emerald-50/30 dark:border-emerald-900"
                    : "border-rose-200 bg-rose-50/30 dark:border-rose-900"
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <p className="font-semibold text-sm">
                    Q{item.questionNumber}. {item.question}
                  </p>
                  {item.isCorrect ? (
                    <Badge className="bg-emerald-600 text-white shrink-0">Correct</Badge>
                  ) : (
                    <Badge variant="destructive" className="shrink-0">Incorrect</Badge>
                  )}
                </div>
                <p className="text-xs mb-1">
                  <span className="font-medium">Your Answer:</span> {item.selectedAnswer}
                </p>
                {!item.isCorrect && (
                  <p className="text-xs mb-1 text-emerald-700 dark:text-emerald-300">
                    <span className="font-medium">Correct Answer:</span> {item.correctAnswer}
                  </p>
                )}
                <p className="text-xs text-muted-foreground mt-1.5">
                  <span className="font-medium">Explanation:</span> {item.explanation}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  // =========================================================================
  // RENDER: PHASE 3A - ONE-TO-ONE MOCK INTERVIEW (No Quit button!)
  // =========================================================================
  if (phase === "interview_active") {
    const progressPct = Math.min(100, (mainQuestionsAsked / plannedMainQuestions) * 100);
    return (
      <div className="space-y-5">
        <Card>
          <CardContent className="p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{interviewSubjectLabel}</Badge>
                <Badge className="bg-primary/10 text-primary">{interviewDifficulty}</Badge>
                {interviewHasResume && (
                  <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">
                    Resume Context Active
                  </Badge>
                )}
                {currentQuestionIsFollowUp && (
                  <Badge className="bg-amber-100 text-amber-800 border-amber-200">Follow-Up Probe</Badge>
                )}
              </div>
              <p className="text-sm font-medium">
                Turn {currentTurnNumber} — Core Question {mainQuestionsAsked} of ~{plannedMainQuestions}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const nextAuto = !autoSpeak;
                  setAutoSpeak(nextAuto);
                  if (!nextAuto) stopSpeechSynthesis();
                }}
                className="gap-1.5"
              >
                {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                {autoSpeak ? "Voice On" : "Muted"}
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const textToRead = lastAcknowledgement
                    ? `${lastAcknowledgement} ${currentQuestion}`
                    : `${greetingText} ${currentQuestion}`;
                  speakText(textToRead);
                }}
                disabled={!autoSpeak}
                className="gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Replay Question
              </Button>
            </div>
          </CardContent>
          <div className="px-5 pb-4">
            <Progress value={progressPct} className="h-2" />
          </div>
        </Card>

        {interviewResumeNotice && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200 text-xs">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{interviewResumeNotice}</span>
          </div>
        )}

        {/* Prior Turn Conversation Log */}
        {transcript.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-muted-foreground">Interview History ({transcript.length} completed)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 max-h-60 overflow-y-auto">
              {transcript.map((item, idx) => (
                <div key={idx} className="p-3 rounded-lg bg-gray-50/70 dark:bg-gray-900/40 border text-xs space-y-1">
                  <p className="font-semibold">
                    Interviewer ({item.isFollowUp ? "Follow-up" : `Q${item.turnNumber}`}): {item.question}
                  </p>
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">You:</span> {item.answer}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Current Interviewer Prompt & Conversational Acknowledgement */}
        <Card className="border-primary/30">
          <CardContent className="p-6 space-y-4">
            {currentTurnNumber === 1 && greetingText && (
              <p className="text-sm text-muted-foreground italic">{greetingText}</p>
            )}
            {lastAcknowledgement && (
              <div className="p-3.5 rounded-lg bg-primary/5 border border-primary/20 text-sm">
                <span className="font-semibold text-primary">Interviewer: </span>
                {lastAcknowledgement}
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                {currentQuestionIsFollowUp ? "Follow-Up Question" : `Interview Question ${mainQuestionsAsked}`}
              </p>
              <h3 className="text-base sm:text-lg font-semibold leading-relaxed">{currentQuestion}</h3>
            </div>

            {isSpeaking && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 text-xs text-blue-900 dark:text-blue-200">
                <span className="flex items-center gap-2 font-medium">
                  <Volume2 className="h-4 w-4 animate-pulse" />
                  Interviewer is speaking the question... Microphone & submission unlock when audio finishes.
                </span>
                <Button type="button" size="sm" variant="outline" onClick={stopSpeechSynthesis}>
                  Stop Audio & Answer Now
                </Button>
              </div>
            )}

            {/* Answer Controls: Web Speech STT + Editable Textarea Fallback */}
            <div className="space-y-3 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="interview-answer-input" className="text-sm font-medium">
                  Your Answer (Speak via Mic or Type Directly)
                </Label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={isListening ? "destructive" : "outline"}
                    onClick={startListening}
                    disabled={isSpeaking || loading || !sttSupported}
                    className="gap-1.5"
                  >
                    {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                    {isListening ? "Stop Recording" : "Speak Answer"}
                  </Button>
                </div>
              </div>

              {isListening && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping" />
                  Listening in English... {interimText ? `Interim: "${interimText}"` : "Speak clearly into your microphone."}
                </div>
              )}

              {micError && (
                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{micError}</span>
                </div>
              )}

              {!sttSupported && !micError && (
                <p className="text-xs text-muted-foreground">
                  Browser voice input is unavailable here; type your full answer below cleanly.
                </p>
              )}

              <Textarea
                id="interview-answer-input"
                value={candidateAnswer}
                onChange={(e) => {
                  setCandidateAnswer(e.target.value);
                  finalizedTranscriptRef.current = e.target.value;
                }}
                placeholder={
                  isSpeaking
                    ? "Waiting for interviewer audio to finish..."
                    : "Your spoken transcription will appear here. You can also type or edit your response before submitting..."
                }
                rows={5}
                disabled={isSpeaking || loading}
              />

              {error && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-rose-800 dark:text-rose-200 text-sm">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => handleSubmitInterviewTurn(true)}
                  disabled={isSpeaking || loading}
                  className="text-muted-foreground gap-1.5"
                >
                  <SkipForward className="h-4 w-4" />
                  Skip Question
                </Button>

                <Button
                  type="button"
                  onClick={() => handleSubmitInterviewTurn(false)}
                  disabled={isSpeaking || loading || !candidateAnswer.trim()}
                  className="gap-2"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {loadingMessage}
                    </>
                  ) : (
                    <>
                      Submit Answer
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // =========================================================================
  // RENDER: PHASE 3B - ONE-TO-ONE FINAL INTERVIEW REPORT
  // =========================================================================
  if (phase === "interview_report" && interviewReport) {
    const r = interviewReport;
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <Badge variant="secondary">{r.subjectLabel}</Badge>
                  <Badge className="bg-primary/10 text-primary">{r.difficulty}</Badge>
                  {r.hasResume && (
                    <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">
                      Resume Evaluated
                    </Badge>
                  )}
                </div>
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <Award className="h-5 w-5 text-primary" />
                  Final Interview Evaluation Report
                </h2>
              </div>
              <Button variant="outline" onClick={handleResetAll} className="gap-1.5">
                <RotateCcw className="h-4 w-4" />
                Start New Session
              </Button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-lg border bg-primary/5 col-span-2 sm:col-span-1">
                <p className="text-xs text-muted-foreground">Overall Score</p>
                <p className="text-2xl font-bold text-primary">{r.overallScore} / 100</p>
              </div>
              <div className="p-3.5 rounded-lg border">
                <p className="text-xs text-muted-foreground">Technical Correctness</p>
                <p className="text-xl font-bold">{r.rubricScores.technicalCorrectness} / 10</p>
              </div>
              <div className="p-3.5 rounded-lg border">
                <p className="text-xs text-muted-foreground">Depth</p>
                <p className="text-xl font-bold">{r.rubricScores.depthOfUnderstanding} / 10</p>
              </div>
              <div className="p-3.5 rounded-lg border">
                <p className="text-xs text-muted-foreground">Problem Solving</p>
                <p className="text-xl font-bold">{r.rubricScores.problemSolving} / 10</p>
              </div>
              <div className="p-3.5 rounded-lg border">
                <p className="text-xs text-muted-foreground">Communication</p>
                <p className="text-xl font-bold">{r.rubricScores.communicationClarity} / 10</p>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-gray-700 dark:text-gray-300">{r.overallFeedback}</p>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base text-emerald-700 dark:text-emerald-300">Strong Areas</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <ul className="list-disc pl-5 space-y-1.5">
                {r.strongAreas.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base text-rose-700 dark:text-rose-300">Weak Areas</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <ul className="list-disc pl-5 space-y-1.5">
                {r.weakAreas.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        {/* Resume / Project Observations rendered STRICTLY ONLY if resume was uploaded */}
        {r.hasResume && r.resumeObservations && r.resumeObservations.length > 0 && (
          <Card className="border-emerald-200 dark:border-emerald-900">
            <CardHeader>
              <CardTitle className="text-base">Resume & Project Alignment Observations</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <ul className="list-disc pl-5 space-y-1.5">
                {r.resumeObservations.map((obs, idx) => (
                  <li key={idx}>{obs}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {r.contradictionsOrUnclearStatements.length > 0 && (
          <Card className="border-amber-300 dark:border-amber-800">
            <CardHeader>
              <CardTitle className="text-base text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4" />
                Contradictory or Unclear Statements Observed
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <ul className="list-disc pl-5 space-y-1.5">
                {r.contradictionsOrUnclearStatements.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Improvement Recommendations</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              <ul className="list-disc pl-5 space-y-1.5">
                {r.improvementRecommendations.map((rec, idx) => (
                  <li key={idx}>{rec}</li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Topics to Study Next</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {r.topicsToStudyNext.map((t, idx) => (
                <Badge key={idx} variant="secondary" className="text-xs py-1 px-2.5">
                  {t}
                </Badge>
              ))}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Question-Wise Evaluation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {r.questionWiseEvaluation.map((q) => (
              <div key={q.turnNumber} className="p-4 rounded-xl border bg-gray-50/60 dark:bg-gray-900/40 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-sm">
                    Turn {q.turnNumber}: {q.question}
                  </p>
                  <Badge variant={q.score >= 7 ? "default" : "secondary"} className="shrink-0">
                    {q.score} / 10
                  </Badge>
                </div>
                <p>
                  <span className="font-medium">Response:</span> {q.answer}
                </p>
                <p className="text-emerald-700 dark:text-emerald-300">
                  <span className="font-medium">Strengths:</span> {q.strengths}
                </p>
                <p className="text-muted-foreground">
                  <span className="font-medium">Areas to Improve:</span> {q.gaps}
                </p>
                {q.contradictionDetected && q.contradictionNote && (
                  <p className="text-amber-700 dark:text-amber-300 font-medium">
                    Contradiction Flag: {q.contradictionNote}
                  </p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  return null;
}
