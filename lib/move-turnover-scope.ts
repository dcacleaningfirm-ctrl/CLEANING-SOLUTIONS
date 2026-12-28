export const MOVE_TURNOVER_CODES = new Set(["MOVE249", "MOVE399", "MOVE599"]);

export function turnoverScopeError(code: string, input: unknown): string | null {
  if (!MOVE_TURNOVER_CODES.has(code)) return null;
  const scope = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const bounded = (value: unknown, min: number, max: number) => {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) return false;
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max;
  };
  if (!bounded(scope.bedrooms, 0, 1) || !bounded(scope.bathrooms, 0, 1) ||
      !bounded(scope.squareFootage, 100, 1000) ||
      !bounded(scope.carpetedAreas, 0, code === "MOVE599" ? 3 : 50) ||
      (scope.condition !== "Light" && scope.condition !== "Moderate") ||
      scope.propertyReady !== "Yes" || scope.extras !== "No" ||
      (scope.moveType !== "Move-In" && scope.moveType !== "Move-Out")) {
    return "This starting offer is for a small vacant unit; please request a tailored quote on the move-cleaning page before paying a deposit.";
  }
  return null;
}
