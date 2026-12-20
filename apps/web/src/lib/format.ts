const dtf = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

export function when(v: string | Date | null | undefined): string {
  if (!v) return "never";
  return dtf.format(new Date(v));
}

export function ago(v: string | Date | null | undefined): string {
  if (!v) return "never";
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return when(v);
}

export const providerName = (p: string) => (p === "m365" ? "Microsoft 365" : p === "google" ? "Google Workspace" : p === "source" ? "Source" : p);

export const ROLE_LABELS: Record<string, string> = {
  organisation_admin: "Organisation administrator",
  identity_admin: "Identity administrator",
  group_manager: "Group manager",
  helpdesk_operator: "Helpdesk operator",
  read_only_auditor: "Read-only auditor",
};

export const OP_LABELS: Record<string, string> = {
  create_user: "Create account",
  update_user: "Update account",
  enable_user: "Enable account",
  disable_user: "Disable account",
  assign_licence: "Assign licence",
  remove_licence: "Remove licence",
  add_group_member: "Add to group",
  remove_group_member: "Remove from group",
  create_group: "Create group",
  add_alias: "Add alias",
  remove_alias: "Remove alias",
  set_photo: "Update photo",
  write_back_email: "Write email back to source",
  add_tag_member: "Add tag in source",
  remove_tag_member: "Remove tag in source",
  sync_calendar: "Sync calendar",
  provision_onedrive: "Prepare OneDrive",
  link_identity: "Start managing account",
};
