# 0007 — Character color column and where the images live

- **Status:** accepted
- **Date:** 2026-11-30

## Context

The redesigned week screen lets the owner give each character a color: ten pastel tones, shown as the card border and in the chart. The color must survive a refresh and a device change, so it needs a place in the database. The screen also shows MapleStory boss, crystal and cube images; the app can only serve files under `public/`.

## Decision

1. Add a nullable text column `color` to `game_character` (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, additive and idempotent) with a CHECK that allows only the ten tones listed in the brief (`#b5e0c8, #f6bfcb, #bcd6f4, #f7df9c, #d3c6f2, #f8c9b0, #b3e2e0, #eec1e0, #d5e6a8, #c5cbea`) or NULL. NULL means "the default tone by position". The server validates the value too. Apply it to the `dev` branch first; apply it to `production` only with the human's explicit OK and after the human has downloaded `/export`.
2. Keep the images in the repository under `public/maple/` (boss icons with `index.csv` of `id,name,file`, item icons, meso icons; about 350 KB). A boss image is found by the boss name after removing the difficulty word; there is no image column in the database.

## Alternatives considered

- Browser storage for the color — simple, but lost on another device, and the data would not be in `/export`.
- A free color picker — rejected by the human (saturated colors).
- External image host — adds a dependency and a runtime third-party request for 350 KB.

## Consequences

- One additive schema change; `contracts/pds-schema-v2.json` and the export must learn the new column.
- The images are Nexon game assets: their terms for a public page and for earning money have not been read (see STATUS "License check"). Revisit before the site is made public beyond the owner.

## Amendment 2026-12-01: 24 tones

The human asked for more colors in hue order. The allowed set grows from ten to 24 (the ten old values stay valid, a gray is the last one; the list and Korean names are in `lib/character-colors.ts` and `lib/ui/character-color-names.ts`). The CHECK `game_character_color_check` is dropped and added again with the 24 values (`DROP CONSTRAINT IF EXISTS` then `ADD CONSTRAINT`, idempotent, no data change). The default color of a character without a saved one is `palette[(position * 7) % 24]` so neighbours differ in hue. Applied to `dev` and `test` first, then to `production` on 2026-12-02 with the human's OK and a fresh `/export` (its 4 characters had no color, so nothing could violate the check).
