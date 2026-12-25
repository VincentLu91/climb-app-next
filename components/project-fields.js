"use client";

export default function ProjectFields({ name, gym, onName, onGym, disabled = false }) {
  return (
    <div className="project-fields">
      <label>
        Project name (optional)
        <input
          value={name}
          onChange={(event) => onName(event.target.value)}
          maxLength={80}
          placeholder="e.g. Red V3 – overhang"
          disabled={disabled}
        />
      </label>
      <label>
        Gym (optional)
        <input
          value={gym}
          onChange={(event) => onGym(event.target.value)}
          maxLength={80}
          placeholder="Gym name"
          disabled={disabled}
        />
      </label>
    </div>
  );
}
