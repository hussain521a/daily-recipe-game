import type { AnswerKeyItem, BowlItem, MeasureUnit, ScoreLine, ScoreResult } from "./types";

// Deterministic scoring. Placeholder formula — tune after playtesting.
//   ingredient points = importance_weight × quantity_accuracy
//   possible          = sum of weights for essential + common (one per substitution group)
//   optional / bonus  = extra credit only
//   extras            = flat penalty per ingredient not in the answer key
//   score             = clamp(100 × earned / possible − extras, 0, 100)

const EXTRA_INGREDIENT_PENALTY = 5;
/** Quantity off by this factor (either direction) scores 0 accuracy. */
const ZERO_ACCURACY_RATIO = 3;

const REQUIRED: ReadonlySet<string> = new Set(["essential", "common"]);

/** Convert between g/ml using density; returns null if not convertible. */
export function convertQuantity(
  quantity: number,
  from: MeasureUnit,
  to: MeasureUnit,
  densityGPerMl: number | null,
): number | null {
  if (from === to) return quantity;
  if (!densityGPerMl) return null;
  if (from === "ml" && to === "g") return quantity * densityGPerMl;
  if (from === "g" && to === "ml") return quantity / densityGPerMl;
  return null;
}

export function quantityAccuracy(item: AnswerKeyItem, entry: BowlItem): number {
  const qty = convertQuantity(entry.quantity, entry.unit, item.target_unit, item.ingredients.density_g_per_ml);
  if (qty === null || qty <= 0) return 0;

  const min = item.acceptable_min ?? item.target_quantity;
  const max = item.acceptable_max ?? item.target_quantity;
  if (qty >= min && qty <= max) return 1;

  // Log-scale decay from the nearest acceptable bound.
  const bound = qty < min ? min : max;
  const off = Math.abs(Math.log(qty / bound)) / Math.log(ZERO_ACCURACY_RATIO);
  return Math.max(0, 1 - off);
}

export function scoreSubmission(
  answerKey: AnswerKeyItem[],
  bowl: BowlItem[],
  ingredientNames: Map<number, string>,
): ScoreResult {
  const bowlById = new Map(bowl.map((b) => [b.ingredientId, b]));
  const keyIds = new Set(answerKey.map((k) => k.ingredient_id));

  // Each substitution group (or lone ingredient) is one "slot".
  const slots = new Map<string, AnswerKeyItem[]>();
  for (const item of answerKey) {
    const slotKey = item.substitution_group ?? `ingredient:${item.ingredient_id}`;
    slots.set(slotKey, [...(slots.get(slotKey) ?? []), item]);
  }

  const lines: ScoreLine[] = [];
  let earned = 0;
  let possible = 0;

  for (const items of slots.values()) {
    const required = items.filter((i) => REQUIRED.has(i.importance_category));
    if (required.length > 0) possible += Math.max(...required.map((i) => i.importance_weight));

    // Best-scoring item the player used in this slot.
    let best: { item: AnswerKeyItem; accuracy: number } | null = null;
    for (const item of items) {
      const entry = bowlById.get(item.ingredient_id);
      if (!entry) continue;
      const accuracy = quantityAccuracy(item, entry);
      if (!best || accuracy * item.importance_weight > best.accuracy * best.item.importance_weight) {
        best = { item, accuracy };
      }
    }

    if (best) {
      const points = best.item.importance_weight * best.accuracy;
      earned += points;
      lines.push({
        ingredientId: best.item.ingredient_id,
        name: best.item.ingredients.name,
        category: best.item.importance_category,
        weight: best.item.importance_weight,
        accuracy: best.accuracy,
        points,
        note: best.accuracy === 1 ? "Perfect amount" : best.accuracy > 0 ? "Amount off" : "Way off",
      });
    } else if (required.length > 0) {
      const item = required[0];
      lines.push({
        ingredientId: item.ingredient_id,
        name: required.map((i) => i.ingredients.name).join(" / "),
        category: item.importance_category,
        weight: item.importance_weight,
        accuracy: 0,
        points: 0,
        note: "Missing",
      });
    }
  }

  const extras = bowl.filter((b) => !keyIds.has(b.ingredientId));
  for (const extra of extras) {
    lines.push({
      ingredientId: extra.ingredientId,
      name: ingredientNames.get(extra.ingredientId) ?? `#${extra.ingredientId}`,
      category: "extra",
      weight: 0,
      accuracy: 0,
      points: -EXTRA_INGREDIENT_PENALTY,
      note: "Doesn't belong",
    });
  }

  const extraPenalty = extras.length * EXTRA_INGREDIENT_PENALTY;
  const raw = possible > 0 ? (100 * earned) / possible - extraPenalty : 0;
  const score = Math.round(Math.min(100, Math.max(0, raw)) * 10) / 10;

  return { score, earned, possible, extraPenalty, lines };
}
