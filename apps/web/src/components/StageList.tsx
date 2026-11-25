import type { StageProgress } from "@website-audit/shared";

const STATE_LABEL: Record<StageProgress["state"], string> = {
  pending: "Pending",
  running: "In progress",
  completed: "Done",
  skipped: "Skipped",
  failed: "Failed",
};

export function StageList({ stages }: { stages: StageProgress[] }) {
  return (
    <ol className="stage-list">
      {stages.map((s) => (
        <li key={s.id} className={`stage stage-${s.state}`}>
          <span className="stage-dot" aria-hidden="true">
            {s.state === "completed" && (
              <svg viewBox="0 0 16 16" width="12" height="12">
                <path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {s.state === "failed" && "!"}
          </span>
          <span className="stage-label">{s.label}</span>
          <span className="stage-state">{STATE_LABEL[s.state]}</span>
          {s.note && <span className="stage-note">{s.note}</span>}
        </li>
      ))}
    </ol>
  );
}
