"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "../../hooks/useAuth";
import { useRouter } from "next/navigation";
import {
  MessageCircle,
  Edit,
  MapPin,
  Building,
  Calendar,
  Mail,
  Phone,
  Globe,
  Star,
  FileText,
  Download,
  Eye,
  Briefcase,
  Award as AwardIcon,
  GraduationCap,
  CheckCircle2,
} from "lucide-react";

interface Skill {
  id?: number;
  name: string;
  level: number;
}

interface Experience {
  id?: number;
  title: string;
  company: string;
  location?: string;
  startDate: string;
  endDate?: string;
  current?: boolean;
  description: string;
  skills?: string[];
  period?: string;
}

interface Education {
  id?: number;
  institution: string;
  degree: string;
  field?: string;
  startDate: string;
  endDate?: string;
  grade?: string;
  description?: string;
}

interface Award {
  id?: number;
  title: string;
  organization?: string;
  issuer?: string;
  date: string;
  description?: string;
}

export default function ProfilePage() {
  const authContext = useAuth() as any;
  const user = authContext?.user;
  const loading = authContext?.loading;
  const router = useRouter();

  const getFileInfo = (url: string) => {
    if (!url) return { type: "unknown", name: "Document" };
    const extension = url.split(".").pop()?.toLowerCase();
    switch (extension) {
      case "pdf":
        return { type: "pdf", name: "PDF Document" };
      case "doc":
      case "docx":
        return { type: "word", name: "Word Document" };
      case "jpg":
      case "jpeg":
      case "png":
        return { type: "image", name: "Image Document" };
      default:
        return { type: "file", name: "Document" };
    }
  };

  const handleViewDocument = async (documentUrl: string) => {
    try {
      const fullUrl = documentUrl.startsWith("/api/")
        ? `http://localhost:4000${documentUrl}`
        : documentUrl;
      const newWindow = window.open(fullUrl, "_blank");
      if (!newWindow) {
        alert("Popup blocked. Please allow popups for this site and try again.");
      }
    } catch (error) {
      console.error("Error opening document:", error);
      alert("Error opening document. Please try downloading the file instead or contact support.");
    }
  };

  const handleDownloadDocument = async (documentUrl: string, fileName: string) => {
    try {
      const fullUrl = documentUrl.startsWith("/api/")
        ? `http://localhost:4000${documentUrl}`
        : documentUrl;
      const link = document.createElement("a");
      link.href = fullUrl;
      link.download = fileName;
      link.target = "_blank";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error("Error downloading document:", error);
      alert("Error downloading document. Please try opening the document in a new tab instead.");
    }
  };

  if (loading || !user) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <Card>
          <CardContent className="p-8 text-center text-gray-500">
            Loading profile...
          </CardContent>
        </Card>
      </div>
    );
  }

  const skills: Skill[] = Array.isArray(user.skills) ? user.skills : [];
  const experience: Experience[] = Array.isArray(user.experience) ? user.experience : [];
  const education: Education[] = Array.isArray(user.education) ? user.education : [];
  const awards: Award[] = Array.isArray(user.awards) ? user.awards : [];

  const initials = `${user.firstName?.[0]?.toUpperCase() || ""}${user.lastName?.[0]?.toUpperCase() || ""}` || "U";
  const joinedDate = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })
    : "";

  const headline = [user.currentPosition, user.currentCompany].filter(Boolean).join(" at ");

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Profile Header */}
      <Card className="bg-gradient-to-r from-primary to-primary/90 text-white border-0 shadow-md">
        <CardContent className="p-6 md:p-8">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6 min-w-0">
              <Avatar className="h-24 w-24 border-4 border-white shrink-0">
                <AvatarFallback className="bg-white text-primary text-2xl font-bold overflow-hidden">
                  {user.profileUrl && user.profileUrl !== "" ? (
                    <img
                      src={
                        user.profileUrl.startsWith("/api/")
                          ? `http://localhost:4000${user.profileUrl}`
                          : user.profileUrl
                      }
                      alt="Profile"
                      className="w-full h-full object-cover rounded-full"
                    />
                  ) : (
                    initials
                  )}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <h1 className="text-2xl md:text-3xl font-bold break-words">
                    {user.firstName} {user.lastName}
                  </h1>
                  <Badge variant="secondary" className="capitalize">
                    {user.role}
                  </Badge>
                  {user.isVerified && (
                    <Badge className="bg-emerald-500 text-white border-0 gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      Verified
                    </Badge>
                  )}
                  {user.openToWork && (
                    <Badge className="bg-white/20 text-white border-0">
                      Open to Work
                    </Badge>
                  )}
                </div>

                {headline && (
                  <p className="text-base md:text-lg text-primary-foreground/90 font-medium mb-1">
                    {headline}
                  </p>
                )}

                {user.universityName && (
                  <p className="text-sm md:text-base text-primary-foreground/80 mb-3">
                    {user.universityName.toUpperCase()}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-primary-foreground/80">
                  {user.currentCompany && (
                    <div className="flex items-center gap-1.5">
                      <Building className="h-4 w-4 shrink-0" />
                      <span>{user.currentCompany}</span>
                    </div>
                  )}
                  {user.location && (
                    <div className="flex items-center gap-1.5">
                      <MapPin className="h-4 w-4 shrink-0" />
                      <span>{user.location}</span>
                    </div>
                  )}
                  {user.graduationYear && (
                    <div className="flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 shrink-0" />
                      <span>Class of {user.graduationYear}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              <Button
                variant="secondary"
                className="gap-2"
                onClick={() => router.push("/dashboard/messages")}
              >
                <MessageCircle className="h-4 w-4" />
                Message
              </Button>
              <Button
                variant="secondary"
                className="gap-2 bg-white text-primary hover:bg-white/90"
                onClick={() => router.push("/dashboard/profile/edit")}
              >
                <Edit className="h-4 w-4" />
                Edit Profile
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
        {/* Left Column */}
        <div className="md:col-span-1 min-w-0 space-y-6">
          {/* About */}
          <Card>
            <CardHeader>
              <CardTitle>About</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed break-words">
                {user.about || "No bio added yet. Click Edit Profile to tell others about your background and interests."}
              </p>
              <div className="space-y-2.5 text-sm pt-2 border-t">
                {user.email && (
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail className="h-4 w-4 text-gray-400 shrink-0" />
                    <span className="truncate">{user.email}</span>
                  </div>
                )}
                {user.contactNumber && (
                  <div className="flex items-center gap-2">
                    <Phone className="h-4 w-4 text-gray-400 shrink-0" />
                    <span>+91 {user.contactNumber}</span>
                  </div>
                )}
                {user.website && (
                  <div className="flex items-center gap-2 min-w-0">
                    <Globe className="h-4 w-4 text-gray-400 shrink-0" />
                    <a
                      href={user.website.startsWith("http") ? user.website : `https://${user.website}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary hover:underline truncate"
                    >
                      {user.website}
                    </a>
                  </div>
                )}
                {user.location && (
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="h-4 w-4 text-gray-400 shrink-0" />
                    <span className="truncate">{user.location}</span>
                  </div>
                )}
                {joinedDate && (
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-gray-400 shrink-0" />
                    <span>Joined {joinedDate}</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Skills & Endorsements */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle>Skills & Endorsements</CardTitle>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => router.push("/dashboard/profile/edit?tab=skills")}
              >
                Edit
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {skills.length > 0 ? (
                <>
                  {skills.map((skill, index) => (
                    <div key={skill.id ?? index}>
                      <div className="flex items-center justify-between mb-1.5 gap-2">
                        <span className="font-medium text-sm truncate">{skill.name}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />
                          <span className="text-xs text-gray-600 dark:text-gray-400">{skill.level}%</span>
                        </div>
                      </div>
                      <Progress value={skill.level} className="h-2" />
                    </div>
                  ))}
                  <Button
                    variant="outline"
                    className="w-full mt-2"
                    onClick={() => router.push("/dashboard/profile/edit?tab=skills")}
                  >
                    Manage Skills
                  </Button>
                </>
              ) : (
                <div className="text-center py-4 text-gray-500">
                  <p className="text-sm mb-3">No skills added yet</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => router.push("/dashboard/profile/edit?tab=skills")}
                  >
                    Add Skills
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Documents */}
          <Card>
            <CardHeader>
              <CardTitle>Documents</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {user.documentLink ? (
                <div className="flex flex-col gap-3 p-4 border rounded-lg bg-gray-50 dark:bg-gray-900">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                      <FileText className="h-5 w-5 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-sm truncate">Verification Document</p>
                      <p className="text-xs text-gray-500 truncate">{getFileInfo(user.documentLink).name}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleViewDocument(user.documentLink)}
                      className="gap-1 flex-1"
                    >
                      <Eye className="h-3 w-3" />
                      View
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        handleDownloadDocument(
                          user.documentLink,
                          `${user.firstName}_${user.lastName}_document`
                        )
                      }
                      className="gap-1 flex-1"
                    >
                      <Download className="h-3 w-3" />
                      Download
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="text-center py-6 text-gray-500">
                  <FileText className="h-12 w-12 text-gray-400 mx-auto mb-2" />
                  <p className="text-sm">No documents uploaded</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column */}
        <div className="md:col-span-2 min-w-0">
          <Tabs defaultValue="experience" className="space-y-4">
            <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 h-auto gap-1">
              <TabsTrigger value="experience">Experience</TabsTrigger>
              <TabsTrigger value="education">Education</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
              <TabsTrigger value="awards">Awards</TabsTrigger>
            </TabsList>

            <TabsContent value="experience" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">Work Experience</h3>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push("/dashboard/profile/edit?tab=experience")}
                >
                  Add Experience
                </Button>
              </div>

              {experience.length > 0 ? (
                <div className="space-y-4">
                  {experience.map((exp, index) => (
                    <Card key={exp.id ?? index}>
                      <CardContent className="p-6">
                        <div className="flex items-start gap-4">
                          <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                            <Briefcase className="h-6 w-6 text-primary" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h4 className="font-semibold text-lg break-words">{exp.title}</h4>
                            <p className="text-gray-600 dark:text-gray-300 mb-1">{exp.company}</p>
                            <p className="text-sm text-gray-500 mb-3">
                              {exp.period ||
                                [exp.startDate, exp.current ? "Present" : exp.endDate]
                                  .filter(Boolean)
                                  .join(" - ") ||
                                "Date not specified"}
                              {exp.location && ` • ${exp.location}`}
                            </p>
                            {exp.description && (
                              <p className="text-sm text-gray-700 dark:text-gray-300 mb-4 whitespace-pre-line">
                                {exp.description}
                              </p>
                            )}
                            {Array.isArray(exp.skills) && exp.skills.length > 0 && (
                              <div className="flex flex-wrap gap-2">
                                {exp.skills.map((skill, skillIndex) => (
                                  <Badge key={skillIndex} variant="secondary" className="text-xs">
                                    {skill}
                                  </Badge>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card>
                  <CardContent className="p-6 text-center">
                    <Briefcase className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                    <h3 className="text-lg font-semibold mb-2">No Experience Added</h3>
                    <p className="text-gray-500 mb-4">
                      Add your work experience and roles
                    </p>
                    <Button onClick={() => router.push("/dashboard/profile/edit?tab=experience")}>
                      Add Experience
                    </Button>
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="education" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">Education</h3>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push("/dashboard/profile/edit?tab=education")}
                >
                  Add Education
                </Button>
              </div>

              {education.length > 0 ? (
                <div className="grid gap-4">
                  {education.map((edu, index) => (
                    <Card key={edu.id ?? index}>
                      <CardContent className="p-6">
                        <div className="flex items-start gap-4">
                          <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                            <GraduationCap className="h-6 w-6 text-primary" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h4 className="text-lg font-semibold">{edu.degree}</h4>
                            <p className="text-gray-600 dark:text-gray-300 mb-1">{edu.institution}</p>
                            {edu.field && (
                              <p className="text-sm text-gray-500 mb-1">Field: {edu.field}</p>
                            )}
                            {(edu.startDate || edu.endDate) && (
                              <p className="text-sm text-gray-500 mb-2">
                                {[edu.startDate, edu.endDate || "Present"].filter(Boolean).join(" - ")}
                              </p>
                            )}
                            {edu.grade && (
                              <p className="text-sm text-blue-600 dark:text-blue-400 mb-2">
                                Grade: {edu.grade}
                              </p>
                            )}
                            {edu.description && (
                              <p className="text-sm text-gray-700 dark:text-gray-300">{edu.description}</p>
                            )}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card>
                  <CardContent className="p-6 text-center">
                    <GraduationCap className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                    <h3 className="text-lg font-semibold mb-2">No Education Added</h3>
                    <p className="text-gray-500 mb-4">Add your educational background</p>
                    <Button onClick={() => router.push("/dashboard/profile/edit?tab=education")}>
                      Add Education
                    </Button>
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="documents" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">My Documents</h3>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push("/dashboard/profile/edit?tab=basic")}
                >
                  Manage Documents
                </Button>
              </div>

              <div className="space-y-4">
                {user.documentLink ? (
                  <Card>
                    <CardContent className="p-6">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                        <div className="w-12 h-12 bg-primary/10 rounded-lg flex items-center justify-center shrink-0">
                          <FileText className="h-6 w-6 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h4 className="font-semibold text-lg">Verification Document</h4>
                          <p className="text-gray-600 dark:text-gray-300 mb-1">
                            {getFileInfo(user.documentLink).name}
                          </p>
                          <p className="text-sm text-gray-500">Uploaded for account verification</p>
                        </div>
                        <div className="flex flex-wrap gap-2 shrink-0">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleViewDocument(user.documentLink)}
                            className="gap-2"
                          >
                            <Eye className="h-4 w-4" />
                            View
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              handleDownloadDocument(
                                user.documentLink,
                                `${user.firstName}_${user.lastName}_verification_document`
                              )
                            }
                            className="gap-2"
                          >
                            <Download className="h-4 w-4" />
                            Download
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ) : (
                  <Card>
                    <CardContent className="p-6 text-center">
                      <FileText className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                      <h3 className="text-lg font-semibold mb-2">No Documents Uploaded</h3>
                      <p className="text-gray-500 mb-4">
                        Upload your verification documents to complete your profile
                      </p>
                      <Button onClick={() => router.push("/dashboard/profile/edit?tab=basic")}>
                        Upload Document
                      </Button>
                    </CardContent>
                  </Card>
                )}
              </div>
            </TabsContent>

            <TabsContent value="activity" className="space-y-4">
              <Card>
                <CardContent className="p-6 text-center">
                  <MessageCircle className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold mb-2">No Recent Activity</h3>
                  <p className="text-gray-500">
                    Your recent posts and interactions will appear here
                  </p>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="awards" className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">Awards & Achievements</h3>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => router.push("/dashboard/profile/edit?tab=awards")}
                >
                  Add Award
                </Button>
              </div>

              {awards.length > 0 ? (
                <div className="grid gap-4">
                  {awards.map((award, index) => (
                    <Card key={award.id ?? index}>
                      <CardContent className="p-6">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex-1 min-w-0">
                            <h4 className="text-lg font-semibold">{award.title}</h4>
                            {(award.organization || award.issuer) && (
                              <p className="text-gray-600 dark:text-gray-300 mb-1">
                                {award.organization || award.issuer}
                              </p>
                            )}
                            {award.date && (
                              <p className="text-sm text-gray-500 mb-3">{award.date}</p>
                            )}
                            {award.description && (
                              <p className="text-sm text-gray-700 dark:text-gray-300">
                                {award.description}
                              </p>
                            )}
                          </div>
                          <AwardIcon className="h-6 w-6 text-yellow-500 shrink-0" />
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card>
                  <CardContent className="p-6 text-center">
                    <Star className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                    <h3 className="text-lg font-semibold mb-2">No Awards Added</h3>
                    <p className="text-gray-500 mb-4">Showcase your achievements and awards</p>
                    <Button onClick={() => router.push("/dashboard/profile/edit?tab=awards")}>
                      Add Award
                    </Button>
                  </CardContent>
                </Card>
              )}
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
