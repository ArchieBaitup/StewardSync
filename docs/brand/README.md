# StewardSync brand

StewardSync keeps a charity's people and its IT accounts in step, quietly and safely. The brand should feel the same way: **calm, trustworthy, warm and precise**. It isn't loud and it isn't corporate. Think of a well-run volunteer office, not a security vendor.

## Name and tagline

- Always write **StewardSync**: one word, capital S twice. Never "Steward Sync", "STEWARDSYNC" or "Stewardsync".
- **Tagline:** *The right access for every volunteer. Automatically.*
- **Short descriptor:** Identity automation for charities and churches.

## Logo

The mark is a single unbroken stroke drawn as an **S**, the sync. Beside it sits one amber node, the steward: a person kept in the loop.

| File | Use |
|---|---|
| [`mark.svg`](mark.svg) | App icon, favicon, avatars. Green tile, white stroke, amber node. |
| [`mark-mono.svg`](mark-mono.svg) | One colour (`currentColor`): print, watermarks, embossing. |
| Wordmark | "Steward" in ink and "Sync" in brand green, Manrope Bold, letter-spacing −0.02em. Built in code (`apps/web/src/components/logo.tsx`). |

- **Clear space** around the mark: at least a quarter of its width.
- **Minimum size:** 16px on screen.
- Don't recolour the tile, stretch it, add effects, or put the full-colour mark on a busy photo.
- On the brand-green ground, outline the mark with a hairline at 20% white (as the sign-in page does).

## Colour

Green is the brand. Amber is the spark, used sparingly. Neutrals are warm, never blue-grey.

| Token | Light | Dark | Use |
|---|---|---|---|
| `brand` | `#0F5C4D` Steward green | `#4CC3A0` | Primary buttons, links, selected navigation, focus rings |
| `brand-ink` | `#FFFFFF` | `#062019` | Text on `brand` |
| `accent` | `#F2A541` Amber | `#F5B35C` | The node in the mark, attention dots, highlights. Never body text on white. |
| `ink` | `#13201C` | `#E9EFEC` | Text |
| `muted` | `#5B6661` | `#9BA8A3` | Secondary text |
| `bg` | `#F6F5F1` | `#0C1211` | Page background |
| `surface` | `#FFFFFF` | `#131B19` | Cards, sidebar |
| `subtle` | `#EFEEE8` | `#1A2421` | Hover fills, table headers |
| `line` | `#E2E1DA` | `#24302C` | Borders and dividers |
| `ok` | `#1E7A4C` | `#5BC98A` | Success |
| `warn` | `#8F5600` | `#E8A23B` | Needs attention |
| `bad` | `#B42318` | `#F07167` | Errors and destructive actions |

**Accessibility.** Every text colour above passes WCAG AA (4.5:1) on both `bg` and `surface` in its theme; `ink` reaches about 15:1. Status colours are always paired with words or icons, never colour alone.

## Typography

| Role | Face | Notes |
|---|---|---|
| Display: headings, numbers, wordmark | **Manrope** (variable, SIL OFL) | ExtraBold 800 for page titles, Bold 700 for card titles, tracking −0.015em |
| Text: everything else | **Inter** (variable, SIL OFL) | 14px body, 13px secondary, 11px uppercase labels at +0.08em |

Both are self-hosted (`@fontsource-variable`), so the portal makes no calls to Google Fonts.

| Style | Size / line | Weight |
|---|---|---|
| Page title | 26–28px / 1.15 | Manrope 800 |
| Card title | 15px / 1.4 | Manrope 700 |
| Stat number | 32px / 1 | Manrope 800, tabular |
| Body | 14px / 1.5 | Inter 400 |
| Label | 11px / 1.4 uppercase | Inter 600 |

## Shape, space and depth

- **Radius:** 8px for controls (`rounded-lg`), 16px for cards (`radius-card`), full for badges and avatars.
- **Spacing** on a 4px grid. Cards are padded 24px; pages have 40px gutters on desktop.
- **Depth:** one soft card shadow (`shadow-card`) and one popover shadow (`shadow-pop`). Borders do most of the work.
- **Motion:** short (150ms), and only for feedback such as hover lift or a spinner. Respects reduced motion.

## Iconography

[Lucide](https://lucide.dev) at 16px with a 2px stroke, in `muted` and `ink` when active. One icon per navigation item, never decorative clip-art. Provider logos (Microsoft, Google) appear only on their own sign-in buttons.

## Voice

Plain British English, written like a helpful colleague.

- Say what happened and what to do next: "The logo must be 256 KB or smaller."
- Name the thing, not the system: "Disable Ann's account", not "Execute disable_user".
- Reassure with facts, not adjectives: "Nothing is ever deleted."
- Put the administrator in control rather than warning them off: "Review each change before it happens, or let it run on its own", not "never does anything behind your back".
- No exclamation marks, no jargon such as "provisioning" in the portal, no blame.

## Organisation branding

Each organisation can set a **display name**, an **accent colour** and a **logo** (Settings → Branding). StewardSync stays visible as "Powered by StewardSync" in the sidebar footer.

- **Colour:** whatever colour is picked, StewardSync derives a light-theme and a dark-theme version that keep 4.5:1 contrast for text and for the text on buttons (`packages/core/src/brand.ts`), so a customer can't make the portal unreadable.
- **Logo:** PNG, JPEG or WebP up to 256 KB, recognised by its bytes. SVG is refused, because it can carry script. It's served from the API with `nosniff` and a sandboxing CSP.
