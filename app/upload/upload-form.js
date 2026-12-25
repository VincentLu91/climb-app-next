"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";

import ProjectFields from "@/components/project-fields";
import { projectMetadata } from "@/lib/projects";
import { createClient } from "@/lib/supabase/client";

async function getFileHash(file) {
  const fileBuffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest("SHA-256", fileBuffer);

  return Array.from(new Uint8Array(hashBuffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const UploadForm = forwardRef(function UploadForm(
  {
    initialCoachingSessionId = null,
    composerMode = false,
    messageText = "",
    onAttachmentSent,
    onBusyChange,
  },
  ref,
) {
  const supabase = createClient();
  const router = useRouter();

  const [file, setFile] = useState(null);
  const [projectName, setProjectName] = useState("");
  const [gymName, setGymName] = useState("");
  const [routeNote, setRouteNote] = useState("");
  const [startError, setStartError] = useState("");
  const [uploading, setUploading] = useState(false);
  const submittingRef = useRef(false);

  const [coachingSessionId, setCoachingSessionId] = useState(
    initialCoachingSessionId,
  );
  const [attemptNumber, setAttemptNumber] = useState(1);
  const [sessionFileHashes, setSessionFileHashes] = useState([]);

  useEffect(() => {
    async function loadCoachingSessionState() {
      if (!initialCoachingSessionId) {
        return;
      }

      const supabase = createClient();

      const { data, error } = await supabase
        .from("uploads")
        .select("id, attempt_number, file_hash")
        .eq("coaching_session_id", initialCoachingSessionId)
        .order("attempt_number", { ascending: true });

      if (error) {
        console.error("Failed to load coaching session attempts:", error);
        return;
      }

      const lastUpload = (data ?? [])
        .filter((upload) => upload.attempt_number != null)
        .at(-1);
      const lastAttempt = lastUpload?.attempt_number ?? 0;

      setAttemptNumber(lastAttempt + 1);
      setSessionFileHashes(
        data?.map((upload) => upload.file_hash).filter(Boolean) ?? [],
      );
    }

    loadCoachingSessionState();
  }, [initialCoachingSessionId]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (submittingRef.current || !file || (!composerMode && coachingSessionId))
      return;
    submittingRef.current = true;
    setStartError("");
    setUploading(true);
    onBusyChange?.(true);
    try {
      await submitFile();
    } catch (error) {
      alert(error?.message || "Upload failed. Please try again.");
    } finally {
      submittingRef.current = false;
      setUploading(false);
      onBusyChange?.(false);
    }
  }

  async function submitFile() {
    if (!file) {
      alert("Choose a file first.");
      return;
    }

    const attachmentText = composerMode
      ? messageText.trim()
      : file.type.startsWith("image/")
      ? routeNote.trim()
      : "";
    const currentFileHash = await getFileHash(file);

    if (sessionFileHashes.includes(currentFileHash)) {
      alert("You've already uploaded this photo or video to this project.");
      return;
    }

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      alert("You must be logged in.");
      return;
    }

    const { data: creditBalance, error: creditBalanceError } = await supabase
      .from("credit_balances")
      .select("subscription_credits, topup_credits")
      .eq("user_id", user.id)
      .maybeSingle();

    if (!creditBalanceError) {
      const totalCredits =
        (creditBalance?.subscription_credits ?? 0) +
        (creditBalance?.topup_credits ?? 0);

      const isVideo = file.type.startsWith("video/");
      const requiredCredits = isVideo ? 2 : 1;

      if (totalCredits < requiredCredits) {
        alert(
          `${
            isVideo ? "Video coaching" : "Photo analysis"
          } requires ${requiredCredits} ${
            requiredCredits === 1 ? "credit" : "credits"
          }. You have ${totalCredits} remaining.`,
        );

        router.push(
          isVideo
            ? "/pricing?source=video_analysis"
            : "/pricing?source=image_analysis",
        );

        return;
      }
    }

    const { count: existingUploadCount, error: existingUploadCountError } =
      await supabase
        .from("uploads")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id);

    if (existingUploadCountError) {
      console.error(
        "Failed to check previous uploads for analytics:",
        existingUploadCountError,
      );
    } else if ((existingUploadCount ?? 0) === 0) {
      posthog.capture(
        "first_analysis_clicked",
        {
          onboarding_version: 1,
          media_type: file.type.startsWith("video/") ? "video" : "image",
        },
        {
          send_instantly: true,
        },
      );
    }

    let activeCoachingSessionId = coachingSessionId;

    if (!activeCoachingSessionId) {
      const { data: sessionRow, error: sessionError } = await supabase
        .from("coaching_sessions")
        .insert({
          user_id: user.id,
          ...projectMetadata(projectName, gymName),
        })
        .select()
        .single();

      if (sessionError) {
        console.error("Failed to create coaching session:", sessionError);
        alert("Failed to start project.");
        return;
      }

      activeCoachingSessionId = sessionRow.id;
      setCoachingSessionId(sessionRow.id);
    } else {
      const { data: activeProject, error: projectError } = await supabase
        .from("coaching_sessions")
        .select("id, ended_at")
        .eq("user_id", user.id)
        .eq("id", activeCoachingSessionId)
        .maybeSingle();
      if (projectError || !activeProject || activeProject.ended_at) {
        alert("This project is missing or closed. Return to your projects.");
        return;
      }
    }

    const { data: lastVideo, error: lastVideoError } = await supabase
      .from("uploads")
      .select("attempt_number")
      .eq("user_id", user.id)
      .eq("coaching_session_id", activeCoachingSessionId)
      .eq("media_type", "video")
      .order("attempt_number", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (lastVideoError) {
      alert("Failed to load past attempts.");
      return;
    }
    const currentAttemptNumber = (lastVideo?.attempt_number ?? 0) + 1;

    let previousUploadRow = null;
    let previousAnalysisText = null;
    let previousSessionFocus = null;

    if (currentAttemptNumber === 1) {
      const { data: previousSession, error: previousSessionError } =
        await supabase
          .from("coaching_sessions")
          .select("next_session_focus")
          .eq("user_id", user.id)
          .not("ended_at", "is", null)
          .not("next_session_focus", "is", null)
          .order("ended_at", { ascending: false })
          .limit(1)
          .maybeSingle();

      if (previousSessionError) {
        console.error(
          "Failed to load previous session focus:",
          previousSessionError,
        );
      }

      previousSessionFocus = previousSession?.next_session_focus ?? null;
    }

    if (currentAttemptNumber > 1) {
      const { data, error } = await supabase
        .from("uploads")
        .select("id, attempt_number")
        .eq("coaching_session_id", activeCoachingSessionId)
        .lt("attempt_number", currentAttemptNumber)
        .order("attempt_number", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error) {
        console.error("Failed to load previous attempt:", error);
        alert("Failed to load the previous attempt.");
        return;
      }

      previousUploadRow = data;

      if (previousUploadRow) {
        const { data: previousAnalysis, error: previousAnalysisError } =
          await supabase
            .from("analyses")
            .select("result")
            .eq("upload_id", previousUploadRow.id)
            .eq("status", "completed")
            .maybeSingle();

        if (previousAnalysisError) {
          console.error(
            "Failed to load previous analysis:",
            previousAnalysisError,
          );
          alert("Failed to load the previous coaching feedback.");
          return;
        }

        previousAnalysisText = previousAnalysis?.result ?? null;
      }
    }

    const filePath = `${user.id}/${Date.now()}-${file.name}`;

    const { error: uploadError } = await supabase.storage
      .from("climbing-media")
      .upload(filePath, file, {
        contentType: file.type,
      });

    if (uploadError) {
      console.error("Storage upload error:", uploadError);
      alert("Failed to upload file.");
      return;
    }

    const mediaType = file.type.startsWith("video/") ? "video" : "image";

    const { data: uploadRow, error: databaseError } = await supabase
      .from("uploads")
      .insert({
        user_id: user.id,
        media_path: filePath,
        media_type: mediaType,
        coaching_session_id: activeCoachingSessionId,
        attempt_number: mediaType === "video" ? currentAttemptNumber : null,
        file_hash: currentFileHash,
      })
      .select()
      .single();

    if (databaseError) {
      console.error("Database insert error:", databaseError);
      alert("File uploaded, but database record failed.");
      return;
    }

    const { error: saveUploadChatError } = await supabase
      .from("chat_history")
      .insert({
        user_id: user.id,
        coaching_session_id: activeCoachingSessionId,
        upload_id: uploadRow.id,
        message:
          attachmentText ||
          (mediaType === "video"
            ? `Attempt ${currentAttemptNumber}`
            : "Wall/problem photo"),
        sender: "User",
      });

    if (saveUploadChatError) {
      console.error(
        "Failed to save uploaded attempt to chat:",
        saveUploadChatError,
      );
    }

    const { data: analysisRow, error: analysisError } = await supabase
      .from("analyses")
      .insert({
        upload_id: uploadRow.id,
        status: "pending",
      })
      .select()
      .single();

    if (analysisError) {
      console.error("Analysis insert error:", analysisError);
      alert("Upload saved, but analysis record failed.");
      return;
    }

    const { data: signedUrlData, error: signedUrlError } =
      await supabase.storage
        .from("climbing-media")
        .createSignedUrl(filePath, 3600);

    if (signedUrlError) {
      console.error("Signed URL error:", signedUrlError);
      alert("Upload saved, but media URL creation failed.");
      return;
    }

    if (composerMode && !saveUploadChatError) {
      window.dispatchEvent(
        new CustomEvent("climbing-user-attachment", {
          detail: {
            message:
              attachmentText ||
              (mediaType === "video"
                ? `Attempt ${currentAttemptNumber}`
                : "Wall/problem photo"),
            uploadId: uploadRow.id,
            attachment: {
              media_path: filePath,
              media_type: mediaType,
              attempt_number:
                mediaType === "video" ? currentAttemptNumber : null,
              signedUrl: signedUrlData.signedUrl,
            },
          },
        }),
      );

      setFile(null);
      onAttachmentSent?.();
    }

    if (mediaType === "video") {
      const analyzeResponse = await fetch("/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          videoUrl: signedUrlData.signedUrl,
          sessionId: activeCoachingSessionId,
          attemptNumber: currentAttemptNumber,
          previousAnalysisText,
          previousSessionFocus,
        }),
      });

      const analyzeData = await analyzeResponse.json();

      if (!analyzeResponse.ok) {
        console.error("Analyze API error:", analyzeData);

        if (
          analyzeData.code === "SUBSCRIPTION_REQUIRED" ||
          analyzeData.code === "INSUFFICIENT_CREDITS"
        ) {
          posthog.capture(
            "paywall_viewed",
            {
              source: "video_analysis",
            },
            {
              send_instantly: true,
            },
          );

          router.push("/pricing?source=video_analysis");
          return;
        }

        alert("Upload saved, but AI analysis submission failed.");
        return;
      }

      window.dispatchEvent(new Event("credit-balance-refresh"));

      console.log("fal.ai submission:", analyzeData);

      let completedAnalysis = null;

      for (let attempt = 0; attempt < 30; attempt += 1) {
        const statusResponse = await fetch(
          `/api/analyze?requestId=${analyzeData.request_id}`,
        );

        const statusData = await statusResponse.json();

        if (!statusResponse.ok) {
          console.error("Analyze status error:", statusData);
          alert("AI analysis was submitted, but status check failed.");
          return;
        }

        console.log("fal.ai status:", statusData);

        if (statusData.status === "COMPLETED") {
          completedAnalysis = statusData;
          break;
        }

        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      if (!completedAnalysis) {
        alert("AI analysis is still processing.");
        return;
      }

      console.log("fal.ai completed result:", completedAnalysis.result);

      const analysisText = completedAnalysis.result?.output;

      if (!analysisText) {
        alert("AI analysis completed, but no result text was returned.");
        return;
      }

      const { error: saveAnalysisError } = await supabase
        .from("analyses")
        .update({
          status: "completed",
          result: analysisText,
          model_provider: "fal.ai",
          model_name: "fal-ai/video-understanding",
          completed_at: new Date().toISOString(),
        })
        .eq("id", analysisRow.id);

      if (saveAnalysisError) {
        console.error("Failed to save analysis result:", saveAnalysisError);
        alert("AI analysis completed, but saving the result failed.");
        return;
      }

      posthog.capture("attempt_analyzed", {
        session_id: activeCoachingSessionId,
        attempt_number: currentAttemptNumber,
        is_retry: currentAttemptNumber > 1,
      });

      const { data: savedCoachMessage, error: saveChatError } = await supabase
        .from("chat_history")
        .insert({
          user_id: user.id,
          coaching_session_id: activeCoachingSessionId,
          message: analysisText,
          sender: "ChatGPT",
        })
        .select("id")
        .single();

      if (saveChatError) {
        console.error(
          "Failed to save coaching feedback to chat:",
          saveChatError,
        );
      } else {
        window.dispatchEvent(
          new CustomEvent("climbing-coach-message", {
            detail: {
              id: savedCoachMessage.id,
              message: analysisText,
              coachingHelpful: null,
            },
          }),
        );
      }

      const progressResponse = await fetch("/api/update-progress", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          analysisText,
        }),
      });

      const progressData = await progressResponse.json();

      if (!progressResponse.ok) {
        console.error("Progress update failed:", progressData);
      } else {
        console.log("Progress state:", progressData.updatedState);
        window.dispatchEvent(new Event("credit-balance-refresh"));

        posthog.capture(
          "progression_state_updated",
          {
            session_id: activeCoachingSessionId,
            attempt_number: currentAttemptNumber,
            active_limiter: progressData.updatedState.activeLimiter,
          },
          {
            send_instantly: true,
          },
        );

        window.dispatchEvent(
          new CustomEvent("climbing-progress-update", {
            detail: {
              active_limiter: progressData.updatedState.activeLimiter,
              progress_note: progressData.updatedState.progressNote,
              current_experiment: progressData.updatedState.currentExperiment,
              next_attempt_test: progressData.updatedState.nextAttemptTest,
            },
          }),
        );
      }

      setSessionFileHashes((currentHashes) => [
        ...currentHashes,
        currentFileHash,
      ]);

      if (composerMode) {
        setAttemptNumber((currentAttempt) => currentAttempt + 1);
      }

      console.log("Saved analysis result:", analysisText);
    }

    if (mediaType === "image") {
      const imageResponse = await fetch("/api/analyze-image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          imageUrl: signedUrlData.signedUrl,
          prompt: `This image was sent by a climber during an active coaching session.

USER CONTEXT:
${
  attachmentText ||
  (!composerMode ? projectName.trim() : "") ||
  "The climber did not specify which route or problem they mean."
}

Treat the image as wall or problem context, not as a climbing attempt.

If the climber specifies a route color, treat the visible holds of that color as the intended climbing problem.

Do not confuse multiple holds of the same color with multiple routes.

Only ask for clarification if the image clearly contains more than one separate problem using the same specified color, or if the requested color cannot be identified reliably in the image.

Describe only what is visibly useful for coaching. Do not invent a route sequence, grade, hold type, or movement that cannot be supported by the image.

Give a concise response that helps the climber decide what to work on or what to try next.`,
        }),
      });

      const imageData = await imageResponse.json();

      if (!imageResponse.ok) {
        console.error("Image analysis error:", imageData);

        if (
          imageData.code === "SUBSCRIPTION_REQUIRED" ||
          imageData.code === "INSUFFICIENT_CREDITS"
        ) {
          posthog.capture(
            "paywall_viewed",
            {
              source: "image_analysis",
            },
            {
              send_instantly: true,
            },
          );

          router.push("/pricing?source=image_analysis");
          return;
        }

        alert("Photo uploaded, but image analysis failed.");
        return;
      }

      const analysisText = imageData.output;

      if (!analysisText) {
        alert("Photo analysis completed, but no result text was returned.");
        return;
      }

      const { error: saveImageAnalysisError } = await supabase
        .from("analyses")
        .update({
          status: "completed",
          result: analysisText,
          model_provider: "fal.ai",
          model_name: "openrouter/router/vision",
          completed_at: new Date().toISOString(),
        })
        .eq("id", analysisRow.id);

      if (saveImageAnalysisError) {
        console.error("Failed to save image analysis:", saveImageAnalysisError);
        alert("Photo analysis completed, but saving the result failed.");
        return;
      }

      posthog.capture(
        "wall_photo_used",
        {
          session_id: activeCoachingSessionId,
          has_text_context: Boolean(attachmentText),
        },
        {
          send_instantly: true,
        },
      );

      const { data: savedImageCoachMessage, error: saveImageChatError } =
        await supabase
          .from("chat_history")
          .insert({
            user_id: user.id,
            coaching_session_id: activeCoachingSessionId,
            message: analysisText,
            sender: "ChatGPT",
          })
          .select("id")
          .single();

      if (saveImageChatError) {
        console.error(
          "Failed to save image coaching response:",
          saveImageChatError,
        );
      } else {
        window.dispatchEvent(
          new CustomEvent("climbing-coach-message", {
            detail: {
              id: savedImageCoachMessage.id,
              message: analysisText,
              coachingHelpful: null,
            },
          }),
        );
      }
    }

    console.log("Created upload row:", uploadRow);
    console.log("Created analysis row:", analysisRow);
    console.log("Signed media URL:", signedUrlData.signedUrl);

    window.dispatchEvent(new Event("credit-balance-refresh"));

    if (composerMode) {
      alert("Upload and analysis record saved.");
    } else {
      router.push(`/session/${activeCoachingSessionId}`);
    }
  }

  async function startWithoutMedia() {
    if (submittingRef.current || file || coachingSessionId) return;

    submittingRef.current = true;
    setStartError("");
    setUploading(true);
    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (userError || !user) {
        throw new Error("Please sign in to create a project.");
      }

      const { data: progressState, error: progressStateError } = await supabase
        .from("climber_progress_state")
        .select("active_limiter, current_experiment, next_attempt_test")
        .eq("user_id", user.id)
        .maybeSingle();

      if (progressStateError) {
        console.error(
          "Failed to load climber progress state:",
          progressStateError,
        );
      }

      const { data: session, error: sessionError } = await supabase
        .from("coaching_sessions")
        .insert({ user_id: user.id, ...projectMetadata(projectName, gymName) })
        .select("id")
        .single();

      if (sessionError) {
        console.error("Failed to start coaching session:", sessionError);
        throw new Error("Could not create project.");
      }

      setCoachingSessionId(session.id);
      posthog.capture(
        "coaching_session_started",
        {
          session_id: session.id,
          has_existing_progress: Boolean(progressState?.active_limiter),
        },
        { transport: "sendBeacon", send_instantly: true },
      );

      const kickoffMessage = progressState?.active_limiter
        ? "I've carried your current coaching focus forward. What are you working on for this project? You can tell me, send a photo of the wall or problem, or send your first attempt."
        : "What are you working on for this project? You can tell me, send a photo of the wall or problem, or send your first attempt.";

      const { error: messageError } = await supabase
        .from("chat_history")
        .insert({
          user_id: user.id,
          coaching_session_id: session.id,
          sender: "ChatGPT",
          message: kickoffMessage,
        });

      if (messageError) {
        console.error("Failed to create session kickoff:", messageError);
      }

      router.push(`/session/${session.id}`);
    } catch (error) {
      setStartError(error?.message || "Could not start project.");
    } finally {
      submittingRef.current = false;
      setUploading(false);
    }
  }

  useImperativeHandle(ref, () => ({
    hasFile: Boolean(file),

    submitAttachment: async () => {
      if (!file) {
        return;
      }

      await handleSubmit({
        preventDefault() {},
      });
    },
  }));

  return (
    <form onSubmit={handleSubmit}>
      {(composerMode || !coachingSessionId || uploading) && (
        <>
          <input
            id={`climbing-media-${
              initialCoachingSessionId ?? "new"
            }-${attemptNumber}`}
            key={`${initialCoachingSessionId}-${attemptNumber}`}
            type="file"
            aria-label="Choose a wall photo or attempt video"
            disabled={uploading}
            accept="image/*,video/*"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            style={composerMode ? { display: "none" } : undefined}
          />

          {composerMode ? (
            <>
              <label
                htmlFor={`climbing-media-${
                  initialCoachingSessionId ?? "new"
                }-${attemptNumber}`}
              >
                {file ? file.name : "Attach photo/video"}
              </label>
              <br />
            </>
          ) : (
            <>
              {file?.type.startsWith("image/") ? (
                <div className="project-fields">
                  <label>
                    Route colour or description (optional)
                    <input
                      value={routeNote}
                      onChange={(event) => setRouteNote(event.target.value)}
                      placeholder="e.g. Red holds, starting left of the volume"
                      maxLength={300}
                      disabled={uploading}
                    />
                  </label>
                </div>
              ) : null}
              <ProjectFields
                name={projectName}
                gym={gymName}
                onName={setProjectName}
                onGym={setGymName}
                disabled={uploading}
              />
              <button
                type="submit"
                className="project-start-primary"
                disabled={uploading || !file}
              >
                {uploading && file ? "Analyzing…" : "Start project & analyze"}
              </button>
              {!file && (
                <button
                  type="button"
                  className="project-start-secondary"
                  disabled={uploading}
                  onClick={startWithoutMedia}
                >
                  Start without media
                </button>
              )}
            </>
          )}
        </>
      )}

      {uploading ? (
        <p role="status">
          {file || composerMode
            ? "Uploading and analyzing your media…"
            : "Starting your project…"}
        </p>
      ) : null}
      {startError ? <p role="alert">{startError}</p> : null}
      {!composerMode && coachingSessionId && !uploading ? (
        <>
          <p>
            Your project was created. Continue there to view any saved media or
            feedback.
          </p>
          <button
            type="button"
            onClick={() => router.push(`/session/${coachingSessionId}`)}
          >
            Open project
          </button>
        </>
      ) : null}
    </form>
  );
});

export default UploadForm;
