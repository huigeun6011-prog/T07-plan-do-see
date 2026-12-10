// Generated placeholder for a character without an image. Size comes from CSS (--pd-icon).
function hue(label: string): number {
  let h = 0;
  for (const ch of label) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return h;
}

export function IconTile({ label }: { label: string }) {
  // Placeholder skips the difficulty word so "노말 진힐라" shows 진, not 노.
  const word = label.trim().split(/\s+/).at(-1) ?? "";
  return (
    <span className="pd-icon" style={{ background: `hsl(${hue(label)} 35% 42%)` }} title={label} aria-hidden="true">
      {[...word][0] ?? ""}
    </span>
  );
}
