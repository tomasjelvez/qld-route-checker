import { STATUS_UI, type Status } from "./format.ts";

export function StatusBadge({ status, large = false }: { status: Status; large?: boolean }) {
  const ui = STATUS_UI[status];
  return (
    <span className={`status-badge ${ui.className}${large ? " status-badge-large" : ""}`}>
      <span className="status-icon" aria-hidden="true">
        {ui.icon}
      </span>
      {ui.label}
    </span>
  );
}
