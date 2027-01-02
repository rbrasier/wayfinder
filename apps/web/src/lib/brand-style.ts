import { DEFAULT_BRAND_PALETTE, resolveBrandPalette, type PublicBranding } from "@wayfinder/domain";

// The `:root` overrides the root layout renders server-side so the brand colour
// is in the first paint (ADR-061 §2). Every value is produced by the domain from
// a parsed hex colour, never interpolated from stored text, so this block cannot
// carry injected CSS. Null for an unbranded install: globals.css already holds
// the default ramp.
export const buildBrandStyleSheet = (branding: Pick<PublicBranding, "primaryColour">): string | null => {
  const palette = resolveBrandPalette(branding);
  if (palette === DEFAULT_BRAND_PALETTE) return null;
  const declarations = [
    `--primary:${palette.primaryHsl}`,
    `--ring:${palette.primaryHsl}`,
    `--primary-foreground:${palette.foregroundHsl}`,
    `--wf-primary:${palette.base}`,
    `--primary-hover:${palette.hover}`,
    `--primary-light:${palette.light}`,
    `--primary-dim:${palette.dim}`,
    `--primary-contrast:${palette.foreground}`,
  ];
  return `:root{${declarations.join(";")};}`;
};
