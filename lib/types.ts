// Hand-written row types. Replace with generated types via `npm run db:types` once the schema settles.

export type MeasureUnit = "g" | "ml" | "count";
export type ImportanceCategory = "essential" | "common" | "optional" | "bonus";

export interface DailyGame {
  id: number;
  game_date: string;
  dish_name: string;
  description: string | null;
  difficulty: number | null;
  servings: number;
}

export interface IngredientSearchResult {
  id: number;
  name: string;
  category: string;
  default_unit: MeasureUnit;
  ingredient_type: string;
  matched_alias: string | null;
}

export interface AnswerKeyItem {
  ingredient_id: number;
  importance_category: ImportanceCategory;
  importance_weight: number;
  target_quantity: number;
  target_unit: MeasureUnit;
  acceptable_min: number | null;
  acceptable_max: number | null;
  substitution_group: string | null;
  ingredients: { name: string; density_g_per_ml: number | null };
}

export interface BowlItem {
  ingredientId: number;
  quantity: number;
  unit: MeasureUnit;
}

export interface ScoreLine {
  ingredientId: number;
  name: string;
  category: ImportanceCategory | "extra";
  weight: number;
  accuracy: number; // 0..1
  points: number;
  note: string;
}

export interface ScoreResult {
  score: number; // 0..100
  earned: number;
  possible: number;
  extraPenalty: number;
  lines: ScoreLine[];
}
