import type { CloudProvider, CloudUser } from "@stewardsync/integrations";

/** What the engine knows about one person (built from the database). */
export interface EnginePerson {
  personId: string;
  status: "managed" | "unmanaged" | "excluded";
  displayName: string;
  contact: {
    externalId: string;
    firstName: string;
    lastName: string;
    email: string | null;
    tagIds: string[];
    siteIds: string[];
    imageUrl: string | null;
    imageUploadedAt: string | null;
  } | null;
  user: { externalId: string; hasIcalFeed: boolean } | null;
}

export interface EngineIdentity extends CloudUser {
  /** Row id in cloud_identity. */
  id: string;
  personId: string | null;
  createdByUs: boolean;
  photoHash: string | null;
  missingSince?: string | null;
}

export interface EngineLink {
  personId: string;
  cloudIdentityId: string;
  status: "active" | "suggested" | "rejected" | "unlinked";
  method: string;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export type Condition =
  | { type: "tag"; tagId: string; op: "has" | "lacks" }
  | { type: "attribute"; field: "email" | "firstName" | "lastName" | "siteId"; op: "equals" | "contains" | "ends_with" | "present" | "absent"; value?: string }
  | { type: "has_login_user" };

export interface RuleConditions {
  all?: Condition[];
  any?: Condition[];
  none?: Condition[];
}

export type Action =
  | { type: "ensure_account"; provider: CloudProvider; createIfMissing: boolean; orgUnitPath?: string; usageLocation?: string; requireApproval?: boolean }
  | { type: "assign_licence"; provider: CloudProvider; skuId: string }
  | { type: "add_to_group"; provider: CloudProvider; groupId: string }
  | { type: "add_alias"; provider: CloudProvider; pattern: string }
  | { type: "sync_photo"; provider: CloudProvider }
  | { type: "sync_calendar"; provider: CloudProvider }
  | { type: "write_back_email"; provider: CloudProvider }
  | { type: "provision_onedrive" }
  | { type: "notify"; message: string };

export const ACTION_TYPES = [
  "ensure_account",
  "assign_licence",
  "add_to_group",
  "add_alias",
  "sync_photo",
  "sync_calendar",
  "write_back_email",
  "provision_onedrive",
  "notify",
] as const;

export interface EngineRule {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  conditions: RuleConditions;
  actions: Action[];
}

export interface EngineMapping {
  id: string;
  sourceTagExternalId: string;
  provider: CloudProvider;
  cloudGroupExternalId: string | null;
  /** "bidirectional" is legacy (D12): planned exactly like "source_to_cloud". */
  direction: "source_to_cloud" | "cloud_to_source" | "bidirectional" | "manual";
  createMissing: boolean;
  groupName: string | null;
  groupType: string | null;
  enabled: boolean;
}

export interface ManagedEntry {
  provider: string;
  kind: string;
  subjectRef: string;
  targetRef: string;
  ownerType: string;
  ownerId: string | null;
  value: string | null;
  lostEligibilityAt: string | null;
}

export interface EngineSettings {
  attributeAuthority: Record<string, "source" | "cloud" | "platform">;
  massChangePercent: number;
  massChangeAbsolute: number;
  offboardingAction: "remove_access" | "disable";
  offboardingGraceDays: number;
  emailWriteBack: boolean;
  photoSync: boolean;
}

export interface UsernamePolicyInput {
  provider: CloudProvider;
  domain: string;
  pattern: string;
}

export interface CloudGroupInput {
  provider: CloudProvider;
  externalId: string;
  name: string;
  isDynamic: boolean;
  groupType: string;
  memberIds: string[];
}

export interface SourceTagInput {
  externalId: string;
  name: string;
  isSmart: boolean;
  memberContactIds: string[];
}

// ---------------------------------------------------------------------------
// Change plan
// ---------------------------------------------------------------------------

export type ChangeOp =
  | "create_user"
  | "update_user"
  | "enable_user"
  | "disable_user"
  | "assign_licence"
  | "remove_licence"
  | "add_group_member"
  | "remove_group_member"
  | "create_group"
  | "add_alias"
  | "remove_alias"
  | "set_photo"
  | "write_back_email"
  | "add_tag_member"
  | "remove_tag_member"
  | "sync_calendar"
  | "provision_onedrive"
  | "link_identity";

export interface PlannedChange {
  op: ChangeOp;
  provider: string;
  personId: string | null;
  /** Operation parameters (identity ids, group ids, values...). */
  target: Record<string, unknown>;
  reason: string;
  destructive: boolean;
  /** Who will own the resulting resource in the ledger. */
  owner?: { type: "rule" | "mapping"; id: string };
  idempotencyKey: string;
  requiresApproval?: boolean;
}

export const DEFAULT_AUTHORITY: EngineSettings["attributeAuthority"] = {
  firstName: "source",
  lastName: "source",
  displayName: "source",
  photo: "source",
  username: "cloud",
  aliases: "platform",
  licences: "platform",
};
