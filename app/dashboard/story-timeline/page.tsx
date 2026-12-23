"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "../../hooks/useAuth";
import PostSummaryTimeline, { PostSummary } from "@/components/PostSummaryTimeline";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Clock,
  Sparkles,
  RefreshCw,
  FileText,
  Smile,
  Tags,
  Plus,
  Loader2,
} from "lucide-react";

export default function StoryTimelinePage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth() as any;

  const [refreshKey, setRefreshKey] = useState(0);
  const [timelinePosts, setTimelinePosts] = useState<PostSummary[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [sentimentFilter, setSentimentFilter] = useState("all");
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const loggedInUserId = user?._id || user?.id || "";

  const handleRefresh = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
  }, []);

  // Automatically refresh the logged-in user's timeline when returning to the tab or after post mutations
  useEffect(() => {
    if (!loggedInUserId) return;

    const onFocusOrPostChange = () => {
      setRefreshKey((prev) => prev + 1);
    };

    window.addEventListener("focus", onFocusOrPostChange);
    window.addEventListener("gradnet:post-created", onFocusOrPostChange);
    return () => {
      window.removeEventListener("focus", onFocusOrPostChange);
      window.removeEventListener("gradnet:post-created", onFocusOrPostChange);
    };
  }, [loggedInUserId]);

  const handleLoaded = useCallback((items: PostSummary[]) => {
    setTimelinePosts(items);
    setLastUpdated(
      new Date().toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      })
    );
  }, []);

  const stats = useMemo(() => {
    const positiveCount = timelinePosts.filter(
      (p) => p.sentiment?.toLowerCase() === "positive"
    ).length;
    const uniqueTopics = new Set<string>();
    timelinePosts.forEach((p) => (p.keyTopics || []).forEach((t) => uniqueTopics.add(t)));
    return {
      totalPosts: timelinePosts.length,
      positiveCount,
      uniqueTopicCount: uniqueTopics.size,
      topTopics: [...uniqueTopics].slice(0, 5),
    };
  }, [timelinePosts]);

  if (authLoading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[300px]">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  }

  if (!loggedInUserId) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Please log in to view your personalized Story Timeline.
          </CardContent>
        </Card>
      </div>
    );
  }

  const fullName = `${user?.firstName || ""} ${user?.lastName || ""}`.trim() || "My Account";
  const initials =
    `${user?.firstName?.[0] || ""}${user?.lastName?.[0] || ""}`.toUpperCase() || "ME";
  const avatarSrc = user?.profileUrl
    ? user.profileUrl.startsWith("/api/")
      ? `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"}${user.profileUrl}`
      : user.profileUrl
    : undefined;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-primary" />
            StoryTimeline
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            AI-generated summaries, topics, and sentiment exclusively from your own posts
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push("/dashboard/profile/my-posts")}
            className="gap-2"
          >
            <Plus className="h-4 w-4" />
            Manage My Posts
          </Button>
          <Button type="button" onClick={handleRefresh} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            Refresh Timeline
          </Button>
        </div>
      </div>

      {/* Logged-In User Identity & Real Timeline Summary Card */}
      <Card className="bg-gradient-to-r from-primary/5 via-background to-background border-primary/20">
        <CardContent className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar className="h-12 w-12 border">
              <AvatarImage src={avatarSrc} alt={fullName} />
              <AvatarFallback className="bg-primary text-primary-foreground font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-base">{fullName}</h2>
                <Badge variant="secondary" className="capitalize text-xs">
                  {user?.role || "Member"}
                </Badge>
                {user?.universityName && (
                  <Badge variant="outline" className="text-xs">
                    {user.universityName}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                <span>
                  {lastUpdated
                    ? `Updated at ${lastUpdated} · Based on ${stats.totalPosts} ${
                        stats.totalPosts === 1 ? "post" : "posts"
                      } created by you`
                    : "Loading your personal post timeline..."}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 text-sm">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-background">
              <FileText className="h-4 w-4 text-primary" />
              <span className="font-semibold">{stats.totalPosts}</span>
              <span className="text-xs text-muted-foreground">Posts</span>
            </div>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-background">
              <Smile className="h-4 w-4 text-emerald-600" />
              <span className="font-semibold">{stats.positiveCount}</span>
              <span className="text-xs text-muted-foreground">Positive</span>
            </div>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-background">
              <Tags className="h-4 w-4 text-blue-600" />
              <span className="font-semibold">{stats.uniqueTopicCount}</span>
              <span className="text-xs text-muted-foreground">Topics</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Filters & Real Timeline Feed */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg">My AI Story Timeline</CardTitle>
            <CardDescription>
              Summaries, headings, sentiment, and topics generated strictly from your own posts
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-36 h-9 text-xs" aria-label="Filter by category">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                <SelectItem value="photo">Photo</SelectItem>
                <SelectItem value="event">Event</SelectItem>
                <SelectItem value="location">Location</SelectItem>
                <SelectItem value="feeling">Feeling</SelectItem>
              </SelectContent>
            </Select>

            <Select value={sentimentFilter} onValueChange={setSentimentFilter}>
              <SelectTrigger className="w-36 h-9 text-xs" aria-label="Filter by sentiment">
                <SelectValue placeholder="Sentiment" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sentiments</SelectItem>
                <SelectItem value="positive">Positive</SelectItem>
                <SelectItem value="neutral">Neutral</SelectItem>
                <SelectItem value="negative">Negative</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>

        <CardContent>
          <PostSummaryTimeline
            userId={loggedInUserId}
            refreshKey={refreshKey}
            categoryFilter={categoryFilter}
            sentimentFilter={sentimentFilter}
            emptyMessage="You haven't created any posts yet. Create a post in your feed or My Posts to generate your personal Story Timeline."
            onLoaded={handleLoaded}
          />
        </CardContent>
      </Card>
    </div>
  );
}
