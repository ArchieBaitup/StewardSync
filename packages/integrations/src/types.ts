/** Normalised records shared by the connectors and the sync engine. */

export interface SourceContact {
  externalId: string;
  firstName: string;
  lastName: string;
  email: string | null;
  mobile: string | null;
  siteIds: string[];
  status: string | null;
  imageUrl: string | null;
  imageUploadedAt: Date | null;
  modifiedAt: Date | null;
}

export interface SourceUser {
  externalId: string;
  contactExternalId: string | null;
  name: string;
  email: string | null;
  userType: string | null;
  status: string | null;
  icalUrl: string | null;
}

export interface SourceTagData {
  externalId: string;
  name: string;
  isSmart: boolean;
  memberContactIds: string[];
}

export interface SourceSnapshot {
  contacts: SourceContact[];
  users: SourceUser[];
  tags: SourceTagData[];
  fetchedAt: Date;
  /** True only when every page of every list was retrieved. */
  complete: boolean;
}

export type CloudProvider = "m365" | "google";

export interface CloudUser {
  provider: CloudProvider;
  externalId: string;
  username: string;
  primaryEmail: string | null;
  aliases: string[];
  givenName: string | null;
  surname: string | null;
  displayName: string | null;
  accountEnabled: boolean;
  licences: string[];
  orgUnitPath: string | null;
  employeeId: string | null;
}

export interface CloudGroupData {
  provider: CloudProvider;
  externalId: string;
  name: string;
  email: string | null;
  /** security | m365 | distribution | mail_security | google */
  groupType: string;
  isDynamic: boolean;
  memberIds: string[];
}

export interface LicenceSku {
  skuId: string;
  name: string;
  total: number | null;
  consumed: number | null;
}

export interface CloudSnapshot {
  provider: CloudProvider;
  users: CloudUser[];
  groups: CloudGroupData[];
  skus: LicenceSku[];
  fetchedAt: Date;
  complete: boolean;
}

export interface NewCloudUser {
  username: string;
  givenName: string;
  surname: string;
  displayName: string;
  initialPassword: string;
  usageLocation?: string;
  orgUnitPath?: string;
}

/** Thrown with a message suitable for administrators (see brief section 25). */
export class IntegrationError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status?: number,
    readonly retryable = false,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = "IntegrationError";
  }
}
