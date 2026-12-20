import type { Permission, RoleName } from "@stewardsync/core";

export interface Principal {
  userId: string;
  email: string;
  displayName: string;
  isPlatformOwner: boolean;
  sessionId: string;
  authTime: Date;
}

/** Set on the request by OrgAccessGuard for organisation-scoped routes. */
export interface OrgContext {
  organisationId: string;
  roles: RoleName[];
  permission: Permission;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: Principal;
      orgContext?: OrgContext;
    }
  }
}
