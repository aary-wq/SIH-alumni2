import { NextRequest, NextResponse } from 'next/server';
import { analyzePostForTimeline } from '@/lib/storyTimelineProcessor';

const BACKEND_API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await params;
    const authHeader = request.headers.get('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    if (!userId || !userId.trim()) {
      return NextResponse.json({ error: 'Valid userId is required' }, { status: 400 });
    }

    // Fetch posts created exclusively by this target userId from the backend
    const backendResponse = await fetch(
      `${BACKEND_API_URL}/api/posts/user/${encodeURIComponent(userId)}?limit=50`,
      {
        headers: { Authorization: authHeader },
        cache: 'no-store',
      }
    );

    if (!backendResponse.ok) {
      const errorText = await backendResponse.text();
      return NextResponse.json(
        { error: `Failed to retrieve user posts (${backendResponse.status}): ${errorText}` },
        { status: backendResponse.status >= 400 && backendResponse.status < 500 ? backendResponse.status : 502 }
      );
    }

    const backendData = await backendResponse.json();
    const rawPosts: any[] = Array.isArray(backendData?.posts)
      ? backendData.posts
      : Array.isArray(backendData)
      ? backendData
      : [];

    // Ensure strict author isolation: keep only posts owned by userId
    const posts = rawPosts.filter((p) => {
      if (!p) return false;
      const authorId = typeof p.author === 'object' ? p.author?._id || p.author?.id : p.author;
      return Boolean(authorId) && String(authorId) === String(userId);
    });

    // Analyze each post cleanly through the BART + BART-MNLI + RoBERTa pipeline
    const analyzed = await Promise.all(
      posts.map(async (post: any) => {
        const analysis = await analyzePostForTimeline({
          _id: String(post._id),
          content: String(post.content || ''),
          category: post.category,
          imageUrl: post.imageUrl,
          eventDetails: post.eventDetails,
          locationDetails: post.locationDetails,
          feeling: post.feeling,
        });

        const likesCount = Number(
          post.likeCount ?? post.likesCount ?? (Array.isArray(post.likes) ? post.likes.length : 0)
        );
        const commentsCount = Number(
          post.commentCount ?? post.commentsCount ?? (Array.isArray(post.comments) ? post.comments.length : 0)
        );

        return {
          id: String(post._id),
          title: analysis.title,
          summary: analysis.summary,
          sentiment: analysis.sentiment,
          keyTopics: analysis.keyTopics,
          confidence: analysis.confidence,
          analysisSource: analysis.analysisSource,
          category: post.category || 'general',
          createdAt: post.createdAt,
          ...(post.imageUrl && { imageUrl: post.imageUrl }),
          originalContent: String(post.content || ''),
          ...(post.feeling && { feeling: post.feeling }),
          ...(post.eventDetails?.title && { eventTitle: post.eventDetails.title }),
          ...(post.locationDetails?.placeName && { placeName: post.locationDetails.placeName }),
          likesCount,
          commentsCount,
        };
      })
    );

    // Guarantee distinct descriptive headings across posts in the same timeline
    const usedTitles = new Set<string>();
    const summaries = analyzed.map((item) => {
      let heading = item.title;
      const norm = heading.toLowerCase();
      if (usedTitles.has(norm)) {
        const altTopic = item.keyTopics.find((t) => t !== 'General Update' && !norm.includes(t.toLowerCase()));
        const dateTag = item.createdAt
          ? new Date(item.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          : '';
        heading = altTopic ? `${heading} (${altTopic})` : dateTag ? `${heading} (${dateTag})` : heading;
      }
      usedTitles.add(heading.toLowerCase());
      return { ...item, title: heading };
    });

    return NextResponse.json(summaries);
  } catch (error) {
    console.error('Failed to fetch post summaries:', error);
    return NextResponse.json(
      { error: 'Failed to generate story timeline summaries' },
      { status: 500 }
    );
  }
}
