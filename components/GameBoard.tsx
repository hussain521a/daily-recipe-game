"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { IngredientSearchResult, MeasureUnit, ScoreResult } from "@/lib/types";

interface BowlEntry {
  ingredient: IngredientSearchResult;
  quantity: string;
  unit: MeasureUnit;
}

const UNITS: MeasureUnit[] = ["g", "ml", "count"];

export default function GameBoard({ gameId }: { gameId: number }) {
  const supabase = useMemo(() => createClient(), []);
  const startedAt = useRef(Date.now());

  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<IngredientSearchResult[]>([]);
  const [bowl, setBowl] = useState<BowlEntry[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScoreResult | null>(null);

  // Every player gets an (anonymous) Supabase user so submissions have a user_id.
  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        const { error } = await supabase.auth.signInAnonymously();
        if (error) {
          setError(`Sign-in failed: ${error.message}`);
          return;
        }
      }
      setReady(true);
    })();
  }, [supabase]);

  // Debounced ingredient search (name + aliases).
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc("search_ingredients", { q, max_results: 10 });
      if (error) setError(error.message);
      else setResults((data ?? []) as IngredientSearchResult[]);
    }, 200);
    return () => clearTimeout(timer);
  }, [query, supabase]);

  const inBowl = new Set(bowl.map((b) => b.ingredient.id));

  function addToBowl(ingredient: IngredientSearchResult) {
    if (inBowl.has(ingredient.id)) return;
    setBowl((b) => [...b, { ingredient, quantity: "", unit: ingredient.default_unit }]);
    setQuery("");
    setResults([]);
  }

  function updateEntry(id: number, patch: Partial<BowlEntry>) {
    setBowl((b) => b.map((e) => (e.ingredient.id === id ? { ...e, ...patch } : e)));
  }

  async function submit() {
    setError(null);
    const ingredients = bowl.map((e) => ({
      ingredientId: e.ingredient.id,
      quantity: Number(e.quantity),
      unit: e.unit,
    }));
    if (ingredients.length === 0) return setError("Add some ingredients first.");
    if (ingredients.some((i) => !(i.quantity > 0))) return setError("Every ingredient needs a quantity above 0.");

    setSubmitting(true);
    const res = await fetch("/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        gameId,
        ingredients,
        completionTimeSeconds: Math.round((Date.now() - startedAt.current) / 1000),
      }),
    });
    const body = await res.json().catch(() => ({}));
    setSubmitting(false);
    if (!res.ok) return setError(body.error ?? "Submission failed.");
    setResult(body as ScoreResult);
  }

  if (result) {
    return (
      <section className="card">
        <h3>Your score: {result.score} / 100</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Ingredient</th>
              <th>Type</th>
              <th>Result</th>
              <th>Points</th>
            </tr>
          </thead>
          <tbody>
            {result.lines.map((l) => (
              <tr key={`${l.category}-${l.ingredientId}`} className={l.points < 0 ? "bad" : l.accuracy === 1 ? "good" : ""}>
                <td>{l.name}</td>
                <td>{l.category}</td>
                <td>{l.note}</td>
                <td>{l.points.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );
  }

  return (
    <>
      <section className="card">
        <h3>Pantry</h3>
        <input
          className="input"
          placeholder={ready ? "Search ingredients (e.g. flour, cacao)…" : "Loading…"}
          value={query}
          disabled={!ready}
          onChange={(e) => setQuery(e.target.value)}
        />
        {results.length > 0 && (
          <ul className="results">
            {results.map((r) => (
              <li key={r.id}>
                <button onClick={() => addToBowl(r)} disabled={inBowl.has(r.id)}>
                  {r.name}
                  {r.matched_alias && <span className="muted"> ({r.matched_alias})</span>}
                  <span className="muted"> · {r.category}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h3>Mixing bowl</h3>
        {bowl.length === 0 && <p className="muted">Empty. Search the pantry to add ingredients.</p>}
        {bowl.map((e) => (
          <div className="row" key={e.ingredient.id}>
            <span className="name">{e.ingredient.name}</span>
            <input
              className="input qty"
              type="number"
              min="0"
              step="any"
              value={e.quantity}
              onChange={(ev) => updateEntry(e.ingredient.id, { quantity: ev.target.value })}
            />
            <select value={e.unit} onChange={(ev) => updateEntry(e.ingredient.id, { unit: ev.target.value as MeasureUnit })}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <button onClick={() => setBowl((b) => b.filter((x) => x.ingredient.id !== e.ingredient.id))}>Remove</button>
          </div>
        ))}
        <button className="primary" onClick={submit} disabled={!ready || submitting || bowl.length === 0}>
          {submitting ? "Scoring…" : "Submit recipe"}
        </button>
      </section>

      {error && <p className="error">{error}</p>}
    </>
  );
}
