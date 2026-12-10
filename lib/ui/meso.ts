const EOK = 100000000;

export function formatMesoOk(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const hundredths = Math.floor(value / (EOK / 100));
  return `${(hundredths / 100).toFixed(2)}억`;
}
