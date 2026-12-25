export const PROJECT_FIELDS =
  "id, started_at, ended_at, project_name, gym_name, project_outcome, session_summary, next_session_focus";

export function projectMetadata(name, gym) {
  return {
    project_name: (name ?? "").trim().slice(0, 80) || null,
    gym_name: (gym ?? "").trim().slice(0, 80) || null,
  };
}

export function projectStatus(project) {
  if (!project.ended_at) return "active";
  return project.project_outcome === "sent" ? "sent" : "archived";
}

export function projectStatusLabel(project) {
  if (!project.ended_at) return "In progress";
  if (project.project_outcome === "sent") return "Sent";
  return project.project_outcome === "archived" ? "Archived" : "Closed";
}

export function firstProjectMedia(uploads = []) {
  return [...uploads]
    .filter((upload) => upload.media_path)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0] ?? null;
}
