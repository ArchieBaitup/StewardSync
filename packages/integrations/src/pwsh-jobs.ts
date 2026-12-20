/**
 * Typed jobs for the PowerShell worker (apps/pwsh-worker). Graph can't manage
 * Exchange proxy addresses or distribution lists, and OneDrive
 * pre-provisioning needs SharePoint/PnP cmdlets. Each job type maps to one
 * fixed script; parameters are validated on both sides and never
 * interpolated into a command line.
 */
export const PWSH_QUEUE = "pwsh";

export type PwshJob =
  | { type: "exo.addAlias"; tenantId: string; organization: string; identity: string; address: string }
  | { type: "exo.removeAlias"; tenantId: string; organization: string; identity: string; address: string }
  | { type: "exo.getMailbox"; tenantId: string; organization: string; identity: string }
  | { type: "exo.dlAddMember"; tenantId: string; organization: string; group: string; member: string }
  | { type: "exo.dlRemoveMember"; tenantId: string; organization: string; group: string; member: string }
  | { type: "spo.requestPersonalSite"; tenantId: string; organization: string; sharepointAdminUrl: string; userPrincipalNames: string[] };

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAILISH = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export function validatePwshJob(job: PwshJob): void {
  if (!GUID.test(job.tenantId)) throw new Error("Invalid tenant id");
  // Exchange app-only auth needs the tenant's primary .onmicrosoft.com domain.
  if (!/^[a-z0-9-]+\.onmicrosoft\.com$/i.test(job.organization)) throw new Error("Invalid organization domain");
  switch (job.type) {
    case "exo.addAlias":
    case "exo.removeAlias":
      if (!EMAILISH.test(job.identity) && !GUID.test(job.identity)) throw new Error("Invalid identity");
      if (!EMAILISH.test(job.address)) throw new Error("Invalid alias address");
      return;
    case "exo.getMailbox":
      if (!EMAILISH.test(job.identity) && !GUID.test(job.identity)) throw new Error("Invalid identity");
      return;
    case "exo.dlAddMember":
    case "exo.dlRemoveMember":
      if (!EMAILISH.test(job.group) && !GUID.test(job.group)) throw new Error("Invalid group");
      if (!EMAILISH.test(job.member) && !GUID.test(job.member)) throw new Error("Invalid member");
      return;
    case "spo.requestPersonalSite":
      if (!/^https:\/\/[a-z0-9-]+-admin\.sharepoint\.com\/?$/i.test(job.sharepointAdminUrl)) throw new Error("Invalid SharePoint admin URL");
      if (job.userPrincipalNames.length === 0 || job.userPrincipalNames.length > 199 || !job.userPrincipalNames.every((u) => EMAILISH.test(u))) {
        throw new Error("Invalid user list (1-199 UPNs)");
      }
      return;
  }
}
