"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Clock,
  Image as ImageIcon,
  Calendar,
  MapPin,
  Heart,
  Sparkles,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from "lucide-react";

export interface PostSummary {
  id: string;
  title: string;
  summary: string;
  sentiment: string;
  keyTopics: string[];
  confidence: number;
  analysisSource?: string;
  category: string;
  createdAt: string;
  imageUrl?: string;
  originalContent: string;
  feeling?: string;
  eventTitle?: string;
  placeName?: string;
  likesCount: number;
  commentsCount: number;
}

interface PostSummaryTimelineProps {
  userId: string;
  refreshKey?: number;
  emptyMessage?: string;
  categoryFilter?: string;
  sentimentFilter?: string;
  onLoaded?: (posts: PostSummary[]) => void;
}

export default function PostSummaryTimeline({
  userId,
  refreshKey = 0,
  emptyMessage = "No posts found for this user",
  categoryFilter = "all",
  sentimentFilter = "all",
  onLoaded,
}: PostSummaryTimelineProps) {
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const fetchUserPostSummaries = useCallback(async () => {
    if (!userId) return;
    try {
      setLoading(true);
      setError("");
      const token = localStorage.getItem("token");
      const response = await fetch(`/api/posts/user/${encodeURIComponent(userId)}/summaries`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch post summaries (${response.status})`);
      }

      const data = await response.json();
      const items = Array.isArray(data) ? data : [];
      setPosts(items);
      onLoaded?.(items);
    } catch (err) {
      setError("Failed to load post timeline. Please try again.");
      setPosts([]);
      onLoaded?.([]);
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchUserPostSummaries();
  }, [fetchUserPostSummaries, refreshKey]);

  const toggleExpandOriginal = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case "photo":
        return <ImageIcon className="h-3.5 w-3.5" />;
      case "event":
        return <Calendar className="h-3.5 w-3.5" />;
      case "location":
        return <MapPin className="h-3.5 w-3.5" />;
      case "feeling":
        return <Heart className="h-3.5 w-3.5" />;
      default:
        return <Clock className="h-3.5 w-3.5" />;
    }
  };

  const getSentimentColor = (sentiment: string) => {
    switch (sentiment.toLowerCase()) {
      case "positive":
        return "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800";
      case "negative":
        return "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800";
      default:
        return "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
    }
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="p-8">
          <div className="flex flex-col items-center justify-center gap-3 h-36 text-sm text-muted-foreground">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
            <span>Analyzing posts and generating your story timeline...</span>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card>
        <CardContent className="p-6 text-center space-y-3">
          <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
          <Button variant="outline" size="sm" onClick={fetchUserPostSummaries} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (posts.length === 0) {
    return (
      <Card>
        <CardContent className="p-8">
          <div className="text-center text-muted-foreground space-y-2">
            <Sparkles className="h-10 w-10 mx-auto opacity-50" />
            <p className="text-sm">{emptyMessage}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const visiblePosts = posts.filter((post) => {
    const matchesCat =
      categoryFilter === "all" || post.category?.toLowerCase() === categoryFilter.toLowerCase();
    const matchesSent =
      sentimentFilter === "all" || post.sentiment?.toLowerCase() === sentimentFilter.toLowerCase();
    return matchesCat && matchesSent;
  });

  if (visiblePosts.length === 0) {
    return (
      <Card>
        <CardContent className="p-8 text-center text-sm text-muted-foreground">
          No posts match the selected category or sentiment filter.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {visiblePosts.map((post, index) => {
        const isExpanded = Boolean(expandedIds[post.id]);
        const isLongPost = post.originalContent && post.originalContent.length > post.summary.length + 40;

        return (
          <div key={post.id} className="flex items-start gap-4">
            <div className="flex flex-col items-center">
              <div className="w-8 h-8 bg-primary rounded-full flex items-center justify-center text-white font-bold text-sm shrink-0">
                {index + 1}
              </div>
              {index < visiblePosts.length - 1 && (
                <div className="w-0.5 min-h-[4rem] flex-1 bg-border mt-2" />
              )}
            </div>

            <div className="flex-1 pb-6 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-semibold text-lg leading-snug">{post.title}</h3>
                <span className="text-xs text-muted-foreground shrink-0">
                  {formatDate(post.createdAt)}
                </span>
              </div>

              <p className="text-muted-foreground text-sm mt-1.5 leading-relaxed">{post.summary}</p>

              {/* Metadata */}
              <div className="flex flex-wrap items-center gap-2 mt-3 text-xs">
                <Badge variant="outline" className="text-xs gap-1 capitalize">
                  {getCategoryIcon(post.category)}
                  {post.category}
                </Badge>
                <span className={`px-2 py-0.5 rounded-full border font-medium ${getSentimentColor(post.sentiment)}`}>
                  {post.sentiment}
                </span>
                {post.keyTopics.map((topic, topicIndex) => (
                  <Badge key={topicIndex} variant="secondary" className="text-xs px-2 py-0.5 font-normal">
                    {topic}
                  </Badge>
                ))}
              </div>

              {/* Engagement & Post Context */}
              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground mt-3">
                <div className="flex items-center gap-1">
                  <Heart className="h-3.5 w-3.5" />
                  <span>{post.likesCount} likes</span>
                </div>
                <div className="flex items-center gap-1">
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{post.commentsCount} comments</span>
                </div>
                {post.eventTitle && (
                  <div className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5" />
                    <span>{post.eventTitle}</span>
                  </div>
                )}
                {post.placeName && (
                  <div className="flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>{post.placeName}</span>
                  </div>
                )}
                {post.feeling && (
                  <div className="flex items-center gap-1">
                    <Heart className="h-3.5 w-3.5" />
                    <span>Feeling {post.feeling}</span>
                  </div>
                )}

                {isLongPost && (
                  <button
                    type="button"
                    onClick={() => toggleExpandOriginal(post.id)}
                    className="inline-flex items-center gap-1 text-primary hover:underline ml-auto"
                  >
                    {isExpanded ? (
                      <>
                        Hide original post <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        View original post <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                )}
              </div>

              {isExpanded && (
                <div className="mt-3 p-3 rounded-lg bg-muted/50 border text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
                  {post.originalContent}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
