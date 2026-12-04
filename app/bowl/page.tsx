import { createClient } from "@/lib/supabase/server";
import type { DailyGame } from "@/lib/types";
import BowlExperience from "@/components/BowlExperience";

export const dynamic = "force-dynamic";

export default async function BowlPage() {
  const supabase = await createClient();
  // Match the home page: players can only see published games dated today or earlier.
  const { data: game, error } = await supabase
    .from("daily_games")
    .select("id, game_date, dish_name, description, difficulty, servings")
    .order("game_date", { ascending: false })
    .limit(1)
    .maybeSingle<DailyGame>();

  return (
    <main className="container">
      <header className="header">
        <h1>Daily Recipe Game</h1>
        {game && <p className="muted">{game.game_date}</p>}
      </header>

      {error && <p className="error">Could not load today&apos;s game: {error.message}</p>}
      {!error && !game && <p className="muted">No game published yet. Check back soon.</p>}

      {game && (
        <>
          <section className="dish">
            <h2>{game.dish_name}</h2>
            {game.description && <p>{game.description}</p>}
            <p className="muted">
              Serves {game.servings}
              {game.difficulty ? ` · Difficulty ${game.difficulty}/5` : ""}
            </p>
          </section>
          <BowlExperience gameId={game.id} />
        </>
      )}
    </main>
  );
}
