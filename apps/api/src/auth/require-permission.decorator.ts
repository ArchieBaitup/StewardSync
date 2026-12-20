import { SetMetadata } from "@nestjs/common";
import type { Permission } from "@stewardsync/core";

export const PERMISSION_KEY = "stewardsync:permission";

/** Declare the permission an organisation-scoped route needs. */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION_KEY, permission);
