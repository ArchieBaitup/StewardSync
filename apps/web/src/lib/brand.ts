import { createContext, useContext, type CSSProperties } from "react";
import { useApi } from "./hooks";

export interface Branding {
  displayName: string | null;
  accentColor: string | null;
  palette: { light: string; lightInk: string; dark: string; darkInk: string; adjusted: boolean } | null;
  logo: { version: string } | null;
}

export function useBranding(orgId: string) {
  return useApi<Branding>(`/orgs/${orgId}/branding`);
}

/** CSS variables for [data-org-brand]; values come from the API's validated palette. */
export function brandStyle(b: Branding | null): CSSProperties | undefined {
  if (!b?.palette) return undefined;
  const hex = /^#[0-9a-f]{6}$/;
  const p = b.palette;
  if (![p.light, p.lightInk, p.dark, p.darkInk].every((c) => hex.test(c))) return undefined;
  return { "--org-brand-light": p.light, "--org-brand-ink-light": p.lightInk, "--org-brand-dark": p.dark, "--org-brand-ink-dark": p.darkInk } as CSSProperties;
}

export function logoUrl(orgId: string, b: Branding | null): string | null {
  return b?.logo ? `/api/orgs/${orgId}/branding/logo?v=${encodeURIComponent(b.logo.version)}` : null;
}

export const BrandCtx = createContext<{ branding: Branding | null; reload: () => void }>({ branding: null, reload: () => undefined });
export const useOrgBranding = () => useContext(BrandCtx);
