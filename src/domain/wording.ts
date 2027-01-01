// Fixed user-facing wording (plan section 4.1). Tests check these exact strings.
export const DEMO_NOTICE =
  "Demo only. Not for real navigation. Always follow road signs, permits and NHVR requirements.";

export const NO_KNOWN_CONFLICT_TEXT = "No known conflict in the data we loaded";

export const NOTICES = [
  "Weight limits: partial coverage",
  "Width and length are sent to the routing engine but are not checked.",
  "Legal access (NHVR networks, notices and permits), traffic and closures are not checked.",
] as const;

export const ATTRIBUTION = [
  "© State of Queensland (Transport and Main Roads), CC BY 3.0 AU",
  "© OpenStreetMap contributors, ODbL 1.0",
] as const;
