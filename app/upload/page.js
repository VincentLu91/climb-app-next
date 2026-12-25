import Link from "next/link";
import { redirect } from "next/navigation";

import { firstProjectMedia, projectStatusLabel } from "@/lib/projects";
import { createClient } from "@/lib/supabase/server";

import UploadForm from "./upload-form";
import CheckoutSuccessTracker from "./checkout-success-tracker";
import AuthenticatedNavbar from "@/components/authenticated-navbar";

export default async function UploadPage({ searchParams }) {
  const resolvedSearchParams = await searchParams;
  const filters = [["all", "All"], ["active", "In progress"], ["sent", "Sent"], ["archived", "Archived"]];
  const status = filters.some(([value]) => value === resolvedSearchParams?.status)
    ? resolvedSearchParams.status : "all";
  const historyHref = (page, filter = status) => `/upload?status=${filter}&page=${page}#history-title`;
  const parsedPage = Number.parseInt(resolvedSearchParams?.page, 10);
  const currentPage =
    Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const sessionsPerPage = 6;
  const rangeStart = (currentPage - 1) * sessionsPerPage;
  const rangeEnd = rangeStart + sessionsPerPage - 1;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: progressState, error: progressStateError } = await supabase
    .from("climber_progress_state")
    .select(
      "active_limiter, progress_note, current_experiment, next_attempt_test",
    )
    .eq("user_id", user.id)
    .maybeSingle();

  if (progressStateError) {
    console.error("Failed to load climber progress:", progressStateError);
  }

  let projectQuery = supabase
    .from("coaching_sessions")
    .select(`
      id, started_at, ended_at, project_name, gym_name, project_outcome,
      session_summary, next_session_focus,
      uploads (id, media_path, media_type, created_at)
    `, { count: "exact" })
    .eq("user_id", user.id);
  if (status === "active") projectQuery = projectQuery.is("ended_at", null);
  if (status === "sent") projectQuery = projectQuery.eq("project_outcome", "sent");
  if (status === "archived") projectQuery = projectQuery
    .not("ended_at", "is", null)
    .or("project_outcome.eq.archived,project_outcome.is.null");

  const { data: recentSessions, error: recentSessionsError, count: totalSessionCount } =
    await projectQuery
      .order("ended_at", { ascending: false, nullsFirst: true })
      .order("started_at", { ascending: false })
      .order("id")
      .range(rangeStart, rangeEnd);

  const projectCards = (recentSessions ?? []).map((session) => ({
    ...session,
    cover: firstProjectMedia(session.uploads ?? []),
  }));
  const coverPaths = projectCards.map((session) => session.cover?.media_path).filter(Boolean);
  const signedUrls = new Map();
  if (coverPaths.length) {
    const { data: signed, error } = await supabase.storage.from("climbing-media")
      .createSignedUrls(coverPaths, 3600);
    if (!error) {
      for (const item of signed ?? []) if (item.signedUrl) signedUrls.set(item.path, item.signedUrl);
    }
  }

  if (recentSessionsError) {
    console.error("Failed to load recent sessions:", recentSessionsError);
  }

  const sessionCount = totalSessionCount ?? recentSessions?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(sessionCount / sessionsPerPage));

  if (currentPage > totalPages) {
    redirect(historyHref(totalPages));
  }

  const focusItems = [
    ["Limiter", progressState?.active_limiter],
    ["Progress", progressState?.progress_note],
    ["Current test", progressState?.current_experiment],
    ["Next attempt", progressState?.next_attempt_test],
  ].filter(([, value]) => value);

  return (
    <>
      <CheckoutSuccessTracker />
      <AuthenticatedNavbar />

      <main className="upload-shell">
        <section className="upload-hero" aria-labelledby="upload-title">
          <div className="upload-hero-copy">
            <h1 id="upload-title">Start a project.</h1>
            <p className="intro-copy">
              Share your route or an attempt to get coaching. Keep coming back
              to the same project as you work toward the send.
            </p>
          </div>
        </section>

        <section className="upload-grid" aria-label="Start coaching">
          <div className="upload-primary-panel">
            <div className="panel-heading">
              <h2>Share your route or attempt</h2>
            </div>
            <p className="panel-copy">
              Choose a wall photo (1 credit) or an attempt video (2 credits).
            </p>
            <UploadForm />
          </div>

          <aside className="focus-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">CURRENT COACHING FOCUS</p>
                <h2>What we&apos;re tracking</h2>
              </div>
              <span className="live-dot" aria-hidden="true" />
            </div>
            {focusItems.length ? (
              <div className="focus-list">
                {focusItems.map(([label, value]) => (
                  <div className="focus-item" key={label}>
                    <span>{label}</span>
                    <p>{value}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-copy">
                Your first analyzed attempt will establish a coaching focus here.
              </p>
            )}
          </aside>
        </section>

        <section className="history-section" aria-labelledby="history-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">YOUR COACHING LOG</p>
              <h2 id="history-title">My projects</h2>
            </div>
            <span>
              {sessionCount} {sessionCount === 1 ? "project" : "projects"}
            </span>
          </div>

          <nav className="project-filters" aria-label="Filter projects">
            {filters.map(([value, label]) => (
              <Link key={value} href={historyHref(1, value)} aria-current={status === value ? "page" : undefined}>{label}</Link>
            ))}
          </nav>
          {recentSessionsError ? <p role="alert">Could not load projects. Try refreshing.</p> : projectCards.length ? (
            <div className="history-grid">
              {projectCards.map((session) => {
                const attemptCount = (session.uploads ?? []).filter((upload) => upload.media_type === "video").length;
                const coverUrl = signedUrls.get(session.cover?.media_path);
                return (
                  <article className="history-card project-card" key={session.id}>
                    <Link href={`/session/${session.id}`} className="project-card-link">
                      <div className="history-card-top">
                        <span>Started {new Date(session.started_at).toLocaleDateString()}</span>
                        <span>{projectStatusLabel(session)}</span>
                      </div>
                      <h3>{session.project_name || "Untitled project"}</h3>
                      {session.gym_name ? <p className="history-meta">{session.gym_name}</p> : null}
                      <p className="history-meta">{attemptCount} {attemptCount === 1 ? "attempt" : "attempts"}</p>
                      {session.cover?.media_type === "image" && coverUrl ? (
                        <img className="project-cover" src={coverUrl} alt="First wall photo" loading="lazy" />
                      ) : null}
                      {session.session_summary ? <p className="history-focus">{session.session_summary}</p> : null}
                    </Link>
                    {session.cover?.media_type === "video" && coverUrl ? (
                      <details className="project-cover-video">
                        <summary>Preview first video</summary>
                        <video src={coverUrl} controls preload="none" playsInline />
                      </details>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="history-empty">
              <p>No projects here yet.</p>
              <span>Start a project, or choose another filter.</span>
            </div>
          )}

          {totalPages > 1 && (
            <nav
              className="history-pagination"
              aria-label="Session history pages"
            >
              {currentPage > 1 ? (
                <Link href={historyHref(currentPage - 1)} scroll={false}>
                  ← Previous
                </Link>
              ) : (
                <span className="is-disabled">← Previous</span>
              )}

              <span className="history-page-count">
                Page {currentPage} of {totalPages}
              </span>

              {currentPage < totalPages ? (
                <Link href={historyHref(currentPage + 1)} scroll={false}>
                  Next →
                </Link>
              ) : (
                <span className="is-disabled">Next →</span>
              )}
            </nav>
          )}
        </section>
      </main>
    </>
  );
}
