"use client";

import { permissionsFor, type Permission, type RoleName } from "@stewardsync/core/rbac";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useApi } from "./hooks";

export interface Me {
  id: string;
  email: string;
  displayName: string;
  isPlatformOwner: boolean;
  organisations: { id: string; name: string; slug: string; roles: RoleName[] }[];
  supportAccess: { id: string; name: string; slug: string; expiresAt: string }[];
}

interface OrgCtx {
  me: Me;
  org: { id: string; name: string; roles: RoleName[]; support: boolean };
  can: (p: Permission) => boolean;
}

const Ctx = createContext<OrgCtx | null>(null);

export function useMe() {
  return useApi<Me>("/me");
}

export function OrgProvider({ me, orgId, children }: { me: Me; orgId: string; children: ReactNode }) {
  const value = useMemo<OrgCtx | null>(() => {
    const m = me.organisations.find((o) => o.id === orgId);
    const s = me.supportAccess.find((o) => o.id === orgId);
    if (!m && !s) return null;
    const roles: RoleName[] = m ? m.roles : ["read_only_auditor"];
    const perms = permissionsFor(roles);
    // Support access is read-only whatever the role says.
    const can = (p: Permission) => perms.has(p) && (!s || m !== undefined || p.endsWith(".read"));
    return { me, org: { id: orgId, name: (m ?? s)!.name, roles, support: !m && Boolean(s) }, can };
  }, [me, orgId]);
  if (!value) return <p className="p-10 text-center text-muted">You don&apos;t have access to this organisation.</p>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOrg(): OrgCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOrg outside OrgProvider");
  return v;
}
