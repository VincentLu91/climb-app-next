import { createRequestClient, getRequestUser } from "@/lib/supabase/request";
import { hasAvailableCredits } from "@/lib/subscription/entitlement";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function POST(request) {
  const { analysisText } = await request.json();

  if (!analysisText) {
    return Response.json({ error: "Missing analysisText" }, { status: 400 });
  }

  const { supabase, accessToken } = await createRequestClient(request);

  const {
    data: { user },
  } = await getRequestUser(supabase, accessToken);

  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: currentState, error: currentStateError } = await supabase
    .from("climber_progress_state")
    .select(
      "active_limiter, progress_note, current_experiment, next_attempt_test",
    )
    .eq("user_id", user.id)
    .maybeSingle();

  if (currentStateError) {
    console.error("Failed to load climber progress:", currentStateError);

    return Response.json(
      { error: "Failed to load climber progress" },
      { status: 500 },
    );
  }

  const currentStateText = currentState
    ? [
        `Active limiter: ${currentState.active_limiter || "None"}`,
        `Progress note: ${currentState.progress_note || "None"}`,
        `Current experiment: ${currentState.current_experiment || "None"}`,
        `Next attempt test: ${currentState.next_attempt_test || "None"}`,
      ].join("\n")
    : "No existing progress state.";

  if (!(await hasAvailableCredits(supabase, user.id))) {
    return Response.json(
      {
        error: "Not enough credits.",
        code: "INSUFFICIENT_CREDITS",
      },
      { status: 402 },
    );
  }

  const cohereResponse = await fetch("https://api.cohere.com/v2/chat", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.COHERE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "command-a-plus-05-2026",
      messages: [
        {
          role: "system",
          content: `You maintain a climber's current coaching progression state.

Update the state using the newest visual climbing analysis.

Treat this state as a recent climber-wide coaching hypothesis, not a permanent diagnosis or a record of a specific route. The newest analysis is the strongest evidence only where it contains supported observations. Retain useful prior learning when the newest analysis is inconclusive; do not assert improvement or a recurring weakness without evidence. When a new limiter is supported, update it and preserve the relevant change or uncertainty in the progress note. Do not treat a route-specific cue as universally applicable. Use the newest analysis's concrete next-attempt cue, including what movement outcome would count as success. If no movement outcome can be judged, the next test should obtain the missing evidence instead of inventing a change.

Return exactly four lines:

ACTIVE_LIMITER: <single most important current limiter>
PROGRESS_NOTE: <concise description of what improved, changed, or remained>
CURRENT_EXPERIMENT: <specific coaching cue the climber should currently test>
NEXT_ATTEMPT_TEST: <what the next climbing attempt should verify>

Use only evidence provided below.
Use plain text only.`,
        },
        {
          role: "user",
          content: `CURRENT PROGRESSION STATE:
${currentStateText}

NEWEST VISUAL ANALYSIS:
${analysisText}`,
        },
      ],
    }),
  });

  if (!cohereResponse.ok) {
    const errorText = await cohereResponse.text();
    console.error("Cohere progress update error:", errorText);

    return Response.json(
      { error: "Failed to update climber progress" },
      { status: 500 },
    );
  }

  const cohereData = await cohereResponse.json();

  const progressText =
    cohereData.message?.content?.find((item) => item.type === "text")?.text ??
    "";

  const updatedState = {
    activeLimiter:
      progressText.match(/^ACTIVE_LIMITER:[ \t]*(.*)$/m)?.[1]?.trim() ?? "",
    progressNote:
      progressText.match(/^PROGRESS_NOTE:[ \t]*(.*)$/m)?.[1]?.trim() ?? "",
    currentExperiment:
      progressText.match(/^CURRENT_EXPERIMENT:[ \t]*(.*)$/m)?.[1]?.trim() ?? "",
    nextAttemptTest:
      progressText.match(/^NEXT_ATTEMPT_TEST:[ \t]*(.*)$/m)?.[1]?.trim() ?? "",
  };

  const hasMissingField = Object.values(updatedState).some((value) => !value);

  if (hasMissingField) {
    console.error("Incomplete progress state:", {
      progressText,
      updatedState,
    });

    return Response.json(
      { error: "Incomplete progress state" },
      { status: 500 },
    );
  }

  // Save the state and deduct its credit in the same database transaction.
  const { data: saved, error: saveProgressError } = await getSupabaseAdmin().rpc(
    "save_climber_progress_with_credit",
    {
      p_user_id: user.id,
      p_active_limiter: updatedState.activeLimiter,
      p_progress_note: updatedState.progressNote,
      p_current_experiment: updatedState.currentExperiment,
      p_next_attempt_test: updatedState.nextAttemptTest,
    },
  );

  if (saveProgressError) {
    console.error("Failed to save climber progress:", saveProgressError);

    return Response.json(
      { error: "Failed to save climber progress" },
      { status: 500 },
    );
  }

  if (saved !== true) {
    return Response.json(
      { error: "Not enough credits.", code: "INSUFFICIENT_CREDITS" },
      { status: 402 },
    );
  }

  return Response.json({
    updatedState,
  });
}
