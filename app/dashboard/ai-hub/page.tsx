"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import CareerCopilot from "../../../components/CareerCopilot";
import AIInterviewer from "../../../components/AIInterviewer";
import RoadmapFinder from "../../../components/RoadmapFinder";
import ResumeAnalyzer from "../../../components/ResumeAnalyzer";

export default function AIHubPage() {
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold">AI Hub</h1>
        <p className="text-gray-500 dark:text-gray-400">
          AI-powered tools to accelerate your career readiness and alumni journey
        </p>
      </div>

      <Tabs defaultValue="career-copilot" className="space-y-6">
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto gap-1">
          <TabsTrigger value="career-copilot">Career Copilot</TabsTrigger>
          <TabsTrigger value="ai-interviewer">AI Interviewer</TabsTrigger>
          <TabsTrigger value="roadmap-finder">Roadmap Finder</TabsTrigger>
          <TabsTrigger value="resume-analyzer">Resume Analyzer</TabsTrigger>
        </TabsList>

        <TabsContent value="career-copilot">
          <CareerCopilot />
        </TabsContent>

        <TabsContent value="ai-interviewer">
          <AIInterviewer />
        </TabsContent>

        <TabsContent value="roadmap-finder">
          <RoadmapFinder />
        </TabsContent>

        <TabsContent value="resume-analyzer">
          <ResumeAnalyzer />
        </TabsContent>
      </Tabs>
    </div>
  );
}
