import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { scoreSubmission } from "@/lib/scoring";
import type { AnswerKeyItem, BowlItem, MeasureUnit } from "@/lib/types";

const UNITS: ReadonlySet<string> = new Set<MeasureUnit>(["g", "ml", "count"]);

interface SubmitBody {
  gameId: number;
  ingredients: BowlItem[];
  completionTimeSeconds?: number;
}

function parseBody(body: unknown): SubmitBody | null {
  if (!body || typeof body !== "object") return null;
  const { gameId, ingredients, completionTimeSeconds } = body as Record<string, unknown>;
  if (!Number.isInteger(gameId) || !Array.isArray(ingredients) || ingredients.length === 0) return null;

  const seen = new Set<number>();
  const bowl: BowlItem[] = [];
  for (const raw of ingredients) {
    const { ingredientId, quantity, unit } = (raw ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(ingredientId) || seen.has(ingredientId as number)) return null;
    if (typeof quantity !== "number" || !(quantity > 0) || typeof unit !== "string" || !UNITS.has(unit)) return null;
    seen.add(ingredientId as number);
    bowl.push({ ingredientId: ingredientId as number, quantity, unit: unit as MeasureUnit });
  }

  return {
    gameId: gameId as number,
    ingredients: bowl,
    completionTimeSeconds:
      Number.isInteger(completionTimeSeconds) && (completionTimeSeconds as number) >= 0
        ? (completionTimeSeconds as number)
        : undefined,
  };
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = parseBody(await request.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "Invalid submission" }, { status: 400 });

  // The game must be visible to players (RLS checks published + not in the future).
  const { data: game } = await supabase.from("daily_games").select("id").eq("id", body.gameId).maybeSingle();
  if (!game) return NextResponse.json({ error: "Game not found" }, { status: 404 });

  const admin = createAdminClient();

  const { data: existing } = await admin
    .from("submissions")
    .select("id")
    .eq("game_id", body.gameId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (existing) return NextResponse.json({ error: "Already submitted for this game" }, { status: 409 });

  const [{ data: answerKey, error: keyError }, { data: bowlIngredients, error: ingError }] = await Promise.all([
    admin
      .from("game_ingredients")
      .select(
        "ingredient_id, importance_category, importance_weight, target_quantity, target_unit, acceptable_min, acceptable_max, substitution_group, ingredients(name, density_g_per_ml)",
      )
      .eq("game_id", body.gameId)
      .returns<AnswerKeyItem[]>(),
    admin
      .from("ingredients")
      .select("id, name")
      .in(
        "id",
        body.ingredients.map((i) => i.ingredientId),
      ),
  ]);
  if (keyError || ingError || !answerKey || !bowlIngredients) {
    return NextResponse.json({ error: "Failed to load game data" }, { status: 500 });
  }
  if (bowlIngredients.length !== body.ingredients.length) {
    return NextResponse.json({ error: "Unknown ingredient in submission" }, { status: 400 });
  }

  const names = new Map(bowlIngredients.map((i) => [i.id as number, i.name as string]));
  const result = scoreSubmission(answerKey, body.ingredients, names);

  const { data: submission, error: subError } = await admin
    .from("submissions")
    .insert({
      user_id: user.id,
      game_id: body.gameId,
      score: result.score,
      score_breakdown: result,
      completion_time_seconds: body.completionTimeSeconds ?? null,
    })
    .select("id")
    .single();
  if (subError || !submission) {
    const status = subError?.code === "23505" ? 409 : 500;
    return NextResponse.json({ error: status === 409 ? "Already submitted for this game" : "Failed to save" }, { status });
  }

  const { error: itemsError } = await admin.from("submission_ingredients").insert(
    body.ingredients.map((i) => ({
      submission_id: submission.id,
      ingredient_id: i.ingredientId,
      quantity: i.quantity,
      unit: i.unit,
    })),
  );
  if (itemsError) {
    await admin.from("submissions").delete().eq("id", submission.id);
    return NextResponse.json({ error: "Failed to save" }, { status: 500 });
  }

  return NextResponse.json(result);
}
