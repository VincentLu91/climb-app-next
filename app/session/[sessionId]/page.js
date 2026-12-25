import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ChatPanel from "./chat-panel";
import ProjectDetails from "./project-details";
import { PROJECT_FIELDS, projectStatusLabel } from "@/lib/projects";
import ShareClipButton from "./share-clip-button";
import DeleteSessionButton from "./delete-session-button";
import AuthenticatedNavbar from "@/components/authenticated-navbar";

export default async function CoachingSessionPage({ params }) {
  const { sessionId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data: coachingSession } = await supabase
    .from("coaching_sessions")
    .select(PROJECT_FIELDS)
    .eq("id", sessionId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!coachingSession) redirect("/upload");

  const { data: latestUpload, error: latestUploadError } = await supabase
    .from("uploads")
    .select("id, media_path, attempt_number")
    .eq("coaching_session_id", sessionId)
    .eq("media_type", "video")
    .order("attempt_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (latestUploadError)
    console.error("Failed to load latest video upload:", latestUploadError);

  let latestAnalysis = null;
  if (latestUpload) {
    const { data, error } = await supabase
      .from("analyses")
      .select("result")
      .eq("upload_id", latestUpload.id)
      .eq("status", "completed")
      .maybeSingle();
    if (error) console.error("Failed to load latest analysis:", error);
    latestAnalysis = data;
  }

  let latestVideoUrl = null;
  if (latestUpload?.media_path) {
    const { data, error } = await supabase.storage
      .from("climbing-media")
      .createSignedUrl(latestUpload.media_path, 3600);
    if (error) console.error("Failed to create latest video URL:", error);
    latestVideoUrl = data?.signedUrl ?? null;
  }

  const { data: progressState, error: progressStateError } = await supabase
    .from("climber_progress_state")
    .select(
      "active_limiter, progress_note, current_experiment, next_attempt_test",
    )
    .eq("user_id", user.id)
    .maybeSingle();
  if (progressStateError)
    console.error("Failed to load climber progress:", progressStateError);

  const { data: chatHistory, error: chatHistoryError } = await supabase
    .from("chat_history")
    .select(
      `id, message, sender, upload_id, coaching_helpful, uploads (media_path, media_type, attempt_number)`,
    )
    .eq("user_id", user.id)
    .eq("coaching_session_id", sessionId)
    .order("created_at", { ascending: true });
  if (chatHistoryError)
    console.error("Failed to load chat history:", chatHistoryError);

  const initialMessages = await Promise.all(
    (chatHistory || []).map(async (item) => {
      let attachment = null;
      if (item.uploads?.media_path) {
        const { data } = await supabase.storage
          .from("climbing-media")
          .createSignedUrl(item.uploads.media_path, 3600);
        attachment = { ...item.uploads, signedUrl: data?.signedUrl ?? null };
      }
      return {
        id: item.id,
        message: item.message,
        sender: item.sender === "User" ? "user" : "ChatGPT",
        uploadId: item.upload_id,
        coachingHelpful: item.coaching_helpful,
        attachment,
      };
    }),
  );

  return (
    <>
      <AuthenticatedNavbar />

      <main className="session-shell">
        <div className="session-intro">
          <div>
            <p className="eyebrow">CLIMBING PROJECT</p>
            <h1>{coachingSession.project_name || "Untitled project"}</h1>
            <p className="intro-copy">
              {projectStatusLabel(coachingSession)} · Started {new Date(coachingSession.started_at).toLocaleDateString()}
              {coachingSession.gym_name ? ` · ${coachingSession.gym_name}` : ""}
            </p>
            <ProjectDetails project={coachingSession} userId={user.id} />
          </div>
          <div className="session-actions">
            <ShareClipButton
              videoSrc={latestVideoUrl}
              coachingCaption={latestAnalysis?.result ?? ""}
            />
            <DeleteSessionButton sessionId={sessionId} />
          </div>
        </div>
        {coachingSession.session_summary ? (
          <div className="project-summary">
            <h2>Project summary</h2>
            <p>{coachingSession.session_summary}</p>
            {coachingSession.next_session_focus ? <p><strong>Next climbing focus:</strong> {coachingSession.next_session_focus}</p> : null}
          </div>
        ) : null}
        <ChatPanel
          coachingSessionId={sessionId}
          userId={user.id}
          initialMessages={initialMessages}
          initialProgressState={progressState}
          sessionEndedAt={coachingSession.ended_at}
          initialHasSummary={Boolean(coachingSession.session_summary && coachingSession.next_session_focus)}
        />
      </main>
    </>
  );
}
