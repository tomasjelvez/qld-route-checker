export type Status = "conflict" | "review" | "no_data" | "no_known_conflict";

// Lower number = more severe (plan section 5.2).
export const SEVERITY: Record<Status, number> = { conflict: 1, review: 2, no_data: 3, no_known_conflict: 4 };

export function worst(statuses: Iterable<Status>): Status {
  let result: Status = "no_known_conflict";
  for (const s of statuses) if (SEVERITY[s] < SEVERITY[result]) result = s;
  return result;
}
