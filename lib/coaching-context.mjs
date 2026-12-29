// Context windows limit inference input, not the saved project history.
export const MAX_VIDEO_PROMPT_CHARS = 4800;
export const MAX_CHAT_MESSAGE_CHARS = 18000;

export function boundedText(value, limit, keepEnding = false) {
  const text = typeof value === "string" ? value.trim() : "";
  if (limit <= 0) return "";
  if (text.length <= limit) return text;
  if (limit < 8) return text.slice(0, limit);
  if (!keepEnding) return `${text.slice(0, limit - 2)} …`;
  const start = Math.floor((limit - 3) * 0.4);
  return `${text.slice(0, start)} … ${text.slice(-(limit - 3 - start))}`;
}

export function quoteWithinBudget(value, budget, keepEnding = false) {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (!text || budget < 16) return "";
  let limit = Math.min(text.length, budget - 2);
  while (limit > 0) {
    const quoted = JSON.stringify(boundedText(text, limit, keepEnding));
    if (quoted.length <= budget) return quoted;
    limit -= Math.max(1, quoted.length - budget);
  }
  return "";
}

// The caller supplies sections in priority order, but can render earlier
// attempts chronologically. Keep complete instructions and the live question.
export function createContextWindow({ maxChars, measure, render }) {
  const sections = [];
  const assemble = (items) => render(
    [...items].sort((a, b) => a.order - b.order).map(({ text }) => text).join("\n"),
  );
  const fits = (items) => measure(assemble(items)) <= maxChars;

  return {
    add(order, label, value, maxSectionChars, keepEnding = false) {
      const prefix = `${label}: `;
      const base = measure(assemble(sections));
      let budget = Math.min(maxSectionChars, maxChars - base - prefix.length - 1);
      while (budget >= 16) {
        const quoted = quoteWithinBudget(value, budget, keepEnding);
        if (!quoted) return false;
        const item = { order, text: prefix + quoted };
        const proposed = [...sections, item];
        if (fits(proposed)) {
          sections.push(item);
          return true;
        }
        budget -= Math.max(1, measure(assemble(proposed)) - maxChars);
      }
      return false;
    },
    finish() {
      if (!fits(sections)) throw new RangeError("Coaching context exceeds its input budget.");
      return assemble(sections);
    },
  };
}

export function isClimberReport(text) {
  return typeof text === "string" && !!text.trim() &&
    !/^Attempt \d+$/.test(text.trim()) && text.trim() !== "Wall/problem photo";
}

export function normalizeText(text) {
  return typeof text === "string" ? text.trim().replace(/\s+/g, " ") : "";
}
