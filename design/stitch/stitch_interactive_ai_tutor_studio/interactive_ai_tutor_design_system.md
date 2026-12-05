---
name: "Studio Espresso"
description: "A warm, focused study studio design system for the Interactive AI Tutor, pairing tactile espresso-and-terracotta surfaces with crisp sky-teal live indicators and an authentic green chalkboard mode."
---

## Overview

Studio Espresso is built for students in deep study. It avoids cold developer-dashboard tropes in favor of a warm, tactile notebook-and-lamp atmosphere: deep espresso dark surfaces (`#171311`) by default, warm paper light surfaces (`#FFF8F6`) on toggle, terracotta (`#EA580C`) for primary learning actions, and sky teal (`#2DD4BF`) for live voice and board-sync signals. Chalk Scene cards always preserve an authentic green chalkboard surface (`#163325`) regardless of theme mode.

## Colors

The palette uses **Terracotta** (`primary`) for primary actions like starting live voice or sending a question, **Sky Teal** (`secondary`) for real-time voice/board sync indicators, and **Warm Espresso** (`neutral`) for layered study surfaces.

- **Chalkboard Tokens:** Always used on Chalk Scene cards in both dark and light modes so chalk diagrams stay legible and distinct.
- **Status Tokens:** `success`, `warning`, and `error` are reserved strictly for live connection health, voice state, and validation feedback.

```yaml
colors:
  chalkboard: "#163325"
  chalkboard-surface: "#1E4230"
  chalkboard-border: "#2E5E46"
  on-chalkboard: "#ECF7F0"
  chalk-yellow: "#FDE047"
  chalk-cyan: "#67E8F9"
  success: "#10B981"
  on-success: "#032619"
  warning: "#F59E0B"
  on-warning: "#291800"
  light:
    primary: "#A33900"
    on-primary: "#FFFFFF"
    primary-container: "#CC4900"
    on-primary-container: "#FFFBFF"
    secondary: "#006B5F"
    on-secondary: "#FFFFFF"
    secondary-container: "#62FAE3"
    on-secondary-container: "#007165"
    tertiary: "#005DA8"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#0076D2"
    on-tertiary-container: "#FDFCFF"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#FFF8F6"
    on-background: "#1F1B19"
    surface: "#FFF8F6"
    surface-dim: "#E2D8D4"
    surface-bright: "#FFF8F6"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#FCF2EE"
    surface-container: "#F6ECE8"
    surface-container-high: "#F0E6E2"
    surface-container-highest: "#EAE0DD"
    on-surface: "#1F1B19"
    surface-variant: "#FFDBCE"
    on-surface-variant: "#5A4138"
    outline: "#8E7166"
    outline-variant: "#E2BFB2"
    inverse-surface: "#342F2D"
    inverse-on-surface: "#F9EFEB"
    inverse-primary: "#FFB599"
  dark:
    primary: "#FFB599"
    on-primary: "#5A1C00"
    primary-container: "#F66018"
    on-primary-container: "#401100"
    secondary: "#44E2CD"
    on-secondary: "#003731"
    secondary-container: "#03C6B2"
    on-secondary-container: "#004D44"
    tertiary: "#A4C9FF"
    on-tertiary: "#00315D"
    tertiary-container: "#2192FD"
    on-tertiary-container: "#002141"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#171311"
    on-background: "#EAE0DD"
    surface: "#171311"
    surface-dim: "#171311"
    surface-bright: "#3D3836"
    surface-container-lowest: "#110D0B"
    surface-container-low: "#1F1B19"
    surface-container: "#231F1D"
    surface-container-high: "#2E2927"
    surface-container-highest: "#393431"
    on-surface: "#EAE0DD"
    surface-variant: "#5A4138"
    on-surface-variant: "#E2BFB2"
    outline: "#A98A7E"
    outline-variant: "#5A4138"
    inverse-surface: "#EAE0DD"
    inverse-on-surface: "#342F2D"
    inverse-primary: "#A73A00"
```

## Typography

**Rubik** anchors headlines and drawing titles with geometric warmth and strong Arabic/Latin parity. **Plus Jakarta Sans** handles all dialogue, captions, and UI controls for effortless reading. **Spline Sans Mono** renders equations, step indices, latency readouts, and code snippets. All text areas use `dir="auto"` so right-to-left languages (such as Arabic) align naturally.

```yaml
typography:
  display-md:
    fontFamily: "Rubik"
    fontSize: 36px
    fontWeight: 600
    lineHeight: 44px
    letterSpacing: -0.5px
  display-md-mobile:
    fontFamily: "Rubik"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Rubik"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.2px
  headline-md:
    fontFamily: "Rubik"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Rubik"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 23px
    letterSpacing: 0px
  body-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

The workspace is a full-viewport desktop split layout: a compact 56px top bar spans full width, above a two-pane grid where the **Shared Visual Board** occupies ~64% on the left and the **Tutor Dialogue & Voice Dock** occupies ~36% (min 380px, max 460px) on the right. Spacing follows a strict 4px/8px grid.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 16px
```

## Elevation & Depth

Hierarchy relies on tonal surface tiers (`surface-container-low` → `surface-container` → `surface-container-high`) paired with crisp 1px `outline-variant` borders. Focused drawing cards use a subtle `primary` or `secondary` border highlight rather than heavy drop shadows. Modals and drawers sit above a dark scrim (`scrim/60`) without glassmorphic blur.

## Shapes

Compact studio geometry: `10px` radius on drawing cards and modals, `6px` radius on buttons, inputs, and mode badges, and `9999px` pill radius on live status indicators and step pills.

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 10px
  lg: 14px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, purposeful, and honours `prefers-reduced-motion`. Interactive button/pill transitions settle in `120ms`. Board step reveals, laser pointer highlights, and drawer/modal entrances decelerate smoothly over `220ms`. The live voice orb scales with audio amplitude without decorative looping.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

Copy is warm, encouraging, and student-centric. Technical diagnostics ("Sync Trace", model IDs, `.env` warnings) are tucked into an Advanced section or Settings rather than dominating the main study bar. Action labels use clear verbs ("Explain aloud", "Circle to Ask", "Start Live Voice"). Headings use Title Case; helper copy and captions use Sentence case.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Modal** → `@components/modal.html` — `modal-standard`, `modal-alert`, `modal-drawer`
