"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ProjectFields from "@/components/project-fields";
import { createClient } from "@/lib/supabase/client";
import { projectMetadata } from "@/lib/projects";

export default function ProjectDetails({ project, userId }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.project_name ?? "");
  const [gym, setGym] = useState(project.gym_name ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const savingRef = useRef(false);

  async function save(event) {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const { error: updateError } = await createClient()
        .from("coaching_sessions")
        .update(projectMetadata(name, gym))
        .eq("user_id", userId)
        .eq("id", project.id)
        .select("id")
        .single();
      if (updateError) throw updateError;
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(err?.message || "Could not save project details.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <button type="button" className="project-secondary-button" onClick={() => {
        setName(project.project_name ?? "");
        setGym(project.gym_name ?? "");
        setError("");
        setEditing(true);
      }}>
        Edit project details
      </button>
    );
  }

  return (
    <form className="project-edit-form" onSubmit={save}>
      <ProjectFields name={name} gym={gym} onName={setName} onGym={setGym} disabled={saving} />
      {error ? <p role="alert">{error}</p> : null}
      <div className="project-actions">
        <button type="submit" className="project-secondary-button" disabled={saving}>{saving ? "Saving..." : "Save details"}</button>
        <button type="button" className="project-secondary-button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </form>
  );
}
