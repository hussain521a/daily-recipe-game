"use client";

/**
 * /bowl experience – simple 2D version (no Three.js).
 *
 * Flow
 *  - Type anywhere to search the pantry (live). If the search narrows to exactly one ingredient it is equipped automatically.
 *    You can also click an ingredient in the arc.
 *  - Click a tool in the rack: it is instantly "full" of whatever ingredient is equipped. Change ingredient and the tool's contents change with it.
 *  - Click anywhere on the screen (outside the rack / pantry / buttons) to pour. Pouring clears the search but keeps the ingredient,
 *    so clicking again pours another scoop. Rapid clicks are queued.
 *  - Countable ingredients (eggs) need no tool: each click adds one.
 *
 * The authoritative recipe is the list of scoops (`actions`), aggregated into [{ ingredientId, quantity, unit }]
 * and POSTed to /api/submit. Everything animated is presentation only.
 *
 * Two imports below are guesses at your layout – adjust if needed. No extra packages required.
 */
import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { createClient } from "@/lib/supabase/client"; // <-- browser Supabase client used by GameBoard.tsx
import type { ScoreResult } from "@/lib/types";

type Unit = "g" | "ml" | "count";
type Ing = { id: number; name: string; unit: Unit; density: number; alias: string[] }; // density = g per ml; alias = lowercase search names
type Tool = { id: string; label: string; ml: number; w: number; h: number; kind: "cup" | "spoon" };
type Action = { ing: Ing; tool: Tool | null; ml: number };           // ml = volume scooped (count items: 0)
type Anim = { kind: "fill" | "dump" | "drop"; t0: number; dur: number; committed: boolean; tool: Tool | null; ing: Ing };

const ROUND_TIME = 60, BOWL_CAP_ML = 2000, COUNT_ML = 50, MAX_QUEUE = 4;
const TOOLS: Tool[] = [
  { id: "q-tsp", label: "¼ tsp", ml: 1.232, w: 12, h: 8, kind: "spoon" },
  { id: "h-tsp", label: "½ tsp", ml: 2.464, w: 15, h: 10, kind: "spoon" },
  { id: "tsp", label: "1 tsp", ml: 4.929, w: 19, h: 12, kind: "spoon" },
  { id: "tbsp", label: "1 tbsp", ml: 14.787, w: 26, h: 17, kind: "spoon" },
  { id: "q-cup", label: "¼ cup", ml: 59.147, w: 36, h: 34, kind: "cup" },
  { id: "t-cup", label: "⅓ cup", ml: 78.863, w: 40, h: 38, kind: "cup" },
  { id: "h-cup", label: "½ cup", ml: 118.294, w: 46, h: 44, kind: "cup" },
  { id: "cup", label: "1 cup", ml: 236.588, w: 58, h: 56, kind: "cup" },
];

// stage geometry. The viewBox is at least VB_MIN_W wide and grows with the screen, so the icon stays at the left edge
// and the bowl stays centred (bx = width / 2).
const VB_MIN_W = 1100, VB_Y = 50, VB_H = 470, RIM_Y = 185, BR_X = 277.5, BR_Y = 202.5;
const ICON = { x: 130, y: 265, r: 95 }, LIP_Y = 140, TILT = 100;
const stageFor = (bx: number) => ({ x: bx - 210, y: 450 });   // where the equipped tool rests: between icon and bowl

// tool rack layout: every tool hangs from the same rail, tops level, labels on one baseline
const RACK_PAD = 12, RAIL_Y = 14, HANG_Y = 32, LABEL_Y = 108, RACK_H = 118, HANDLE = 15;
const slotW = (t: Tool) => (t.kind === "cup" ? t.w + HANDLE + 14 : 42);
const RACK_W = RACK_PAD * 2 + TOOLS.reduce((s, t) => s + slotW(t), 0);
// dump timeline (seconds): move -> tilt -> pour -> untilt -> return
const T_MOVE = 0.15, T_TILT = 0.3, T_POUR = 0.75, T_UNTILT = 0.9;
const DUR = { fill: 0.3, dump: 1.05, drop: 0.65 };

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => { t = clamp(t, 0, 1); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; };

// ---------- placeholder art: stable pseudo-random color + first-letter symbol ----------
// Later: replace colorFor/symbolFor (or the icon markup) with real art, e.g. <img src={`/icons/${slug}.png`} />
function hash(s: string) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
const colorFor = (ing: Ing) => hslToRgb((hash(`${ing.id}:${ing.name}`) % 360) / 360, 0.62, 0.58);
const symbolFor = (ing: Ing) => ing.name.trim().charAt(0).toUpperCase();
const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
// "solid" ingredients (g / count) make the bowl surface lumpy; liquids (ml) smooth it out
const isSolid = (ing: Ing) => ing.unit !== "ml";

// ---------- drawing helpers ----------
// Origin = tool centre; the handle is on the +x side so the lip (pour side) faces the bowl on the left.
function ToolGlyph({ tool, fill, color, tag }: { tool: Tool; fill: number; color: string; tag: string }) {
  const { w, h } = tool, cid = `clip-${tag}-${tool.id}`;
  const cupPath = `M${-w / 2},${-h / 2} L${w / 2},${-h / 2} L${w * 0.4},${h / 2} L${-w * 0.4},${h / 2} Z`;
  const lvl = h / 2 - clamp(fill, 0, 1) * h;
  return (
    <g>
      {tool.kind === "cup"
        ? <path d={`M${w / 2 - 1},${-h * 0.28} q14,0 14,${h * 0.28} q0,${h * 0.28} -14,${h * 0.28}`} fill="none" stroke="rgba(255,255,255,.7)" strokeWidth={4} />
        : <rect x={w / 2 - 2} y={-2} width={32} height={4} rx={2} fill="#c9d1d4" />}
      <defs><clipPath id={cid}>{tool.kind === "cup" ? <path d={cupPath} /> : <ellipse cx={0} cy={0} rx={w / 2} ry={h / 2} />}</clipPath></defs>
      <g clipPath={`url(#${cid})`}>
        <rect x={-w} y={-h} width={w * 2} height={h * 2} fill="rgba(255,255,255,.12)" />
        {fill > 0.005 && <rect x={-w} y={lvl} width={w * 2} height={h * 2} fill={color} />}
      </g>
      {tool.kind === "cup"
        ? <path d={cupPath} fill="none" stroke="rgba(255,255,255,.85)" strokeWidth={2} />
        : <ellipse cx={0} cy={0} rx={w / 2} ry={h / 2} fill="none" stroke="rgba(255,255,255,.85)" strokeWidth={2} />}
    </g>
  );
}
function lipOffset(tool: Tool, deg: number) {
  const a = (-deg * Math.PI) / 180, lx = -tool.w / 2, ly = tool.kind === "cup" ? -tool.h / 2 : 0;
  return { x: lx * Math.cos(a) - ly * Math.sin(a), y: lx * Math.sin(a) + ly * Math.cos(a) };
}
// Premade dump animation: travel over the bowl, tilt, pour, tilt back, return. `p` = seconds.
function dumpPose(tool: Tool, p: number, bx: number) {
  const STAGE = stageFor(bx);
  const full = lipOffset(tool, TILT), hover = { x: bx - full.x, y: LIP_Y - full.y };
  let x = STAGE.x, y = STAGE.y, rot = 0, fill = 1, pour = 0;
  if (p < T_MOVE) { const e = ease(p / T_MOVE); x = lerp(STAGE.x, hover.x, e); y = lerp(STAGE.y, hover.y, e); }
  else if (p < T_TILT) { x = hover.x; y = hover.y; rot = TILT * ease((p - T_MOVE) / (T_TILT - T_MOVE)); }
  else if (p < T_POUR) { x = hover.x; y = hover.y; rot = TILT; pour = ease((p - T_TILT) / (T_POUR - T_TILT)); fill = 1 - pour; }
  else if (p < T_UNTILT) { x = hover.x; y = hover.y; rot = TILT * (1 - ease((p - T_POUR) / (T_UNTILT - T_POUR))); fill = 0; pour = 1; }
  else { const e = ease((p - T_UNTILT) / (DUR.dump - T_UNTILT)); x = lerp(hover.x, STAGE.x, e); y = lerp(hover.y, STAGE.y, e); fill = 0; pour = 1; }
  const o = lipOffset(tool, rot);
  return { x, y, rot, fill, pour, streaming: p >= T_TILT && p < T_POUR, lip: { x: x + o.x, y: y + o.y } };
}

// ---------- search results -> Ing ----------
type Row = Record<string, unknown>;
function toIng(r: Row): Ing {
  const raw = String(r.default_unit ?? r.unit ?? r.measure ?? "g");
  const unit: Unit = raw === "ml" || raw === "volume" ? "ml" : raw === "count" ? "count" : "g";
  const d = Number(r.density_g_per_ml ?? r.density);
  const aliases = (Array.isArray(r.ingredient_aliases) ? r.ingredient_aliases : []) as Array<{ alias?: unknown }>;
  return { id: Number(r.id), name: String(r.name), unit, density: d > 0 ? d : unit === "ml" ? 1 : 0.6, alias: aliases.map(a => String(a.alias ?? "").toLowerCase()).filter(Boolean) };
}
const volOf = (a: Action) => (a.ing.unit === "count" ? COUNT_ML : a.ml);

// =====================================================================
export default function BowlExperience({
  gameId,
  recipeName = "Today's Recipe",
}: {
  gameId: number;
  recipeName?: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<"intro" | "play" | "submitting" | "done">("intro");
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const [timeLeft, setTimeLeft] = useState(ROUND_TIME);
  const startRef = useRef(0);
  const [q, setQ] = useState("");
  const [pantry, setPantry] = useState<Ing[]>([]);   // the whole catalog, loaded once
  const [sel, setSel] = useState<Ing | null>(null);
  const [toolId, setToolId] = useState<string | null>(null);
  const [actions, setActions] = useState<Action[]>([]);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [scroll, setScroll] = useState(0);
  const scrollTarget = useRef(0);
  const drag = useRef<{ x: number; s: number; moved: boolean } | null>(null);
  const animRef = useRef<Anim | null>(null);
  const pending = useRef(0);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const stageRef = useRef<HTMLDivElement>(null);
  const [vbW, setVbW] = useState(VB_MIN_W);
  useEffect(() => {
    const el = stageRef.current; if (!el) return;
    const ro = new ResizeObserver(() => { if (el.clientHeight > 0) setVbW(Math.max(VB_MIN_W, (VB_H * el.clientWidth) / el.clientHeight)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const BX = vbW / 2, STAGE = stageFor(BX);

  const tool = TOOLS.find(t => t.id === toolId) ?? null;
  const selRef = useRef(sel); selRef.current = sel;
  const toolRef = useRef(tool); toolRef.current = tool;
  const anim = animRef.current;
  const p = anim ? (performance.now() - anim.t0) / 1000 : 0;
  const busy = !!anim && anim.kind !== "fill";   // the quick "tool fills up" flourish never blocks a pour

  // ---- load the whole pantry once (public catalog data, no answer key); search then filters locally and instantly
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cols = "id,name,default_unit,density_g_per_ml,ingredient_aliases(alias)";
      let rows: Row[] | null = null;
      const t = await supabase.from("ingredients").select(cols).order("name");
      if (!t.error && t.data?.length) rows = t.data as Row[];
      else {   // fallback: the documented search RPC with an empty query
        const r = await supabase.rpc("search_ingredients", { q: "", max_results: 200 });
        if (!r.error && r.data?.length) rows = r.data as Row[];
        else if (t.error || r.error) setError(`Couldn't load the pantry: ${(t.error ?? r.error)?.message}`);
      }
      if (!cancelled && rows) setPantry(rows.map(toIng));
    })();
    return () => { cancelled = true; };
  }, [supabase]);

  // ---- live filter (name or alias; prefix matches first)
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase(); if (!s) return pantry;
    const rank = (i: Ing) => { const n = i.name.toLowerCase(); return n.startsWith(s) ? 0 : n.includes(s) ? 1 : i.alias.some(a => a.startsWith(s)) ? 2 : i.alias.some(a => a.includes(s)) ? 3 : 9; };
    return pantry.filter(i => rank(i) < 9).sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
  }, [q, pantry]);

  // exactly one match => equip it automatically
  useEffect(() => {
    if (phase === "play" && q.trim() && filtered.length === 1) { setSel(filtered[0]); setMsg(""); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered]);

  // keep the arc centred on the equipped ingredient (or the start of the list) whenever the list changes
  useEffect(() => {
    const idx = selRef.current ? filtered.findIndex(i => i.id === selRef.current!.id) : -1;
    const t = idx >= 0 ? idx : 0; scrollTarget.current = t; setScroll(t);
  }, [filtered]);

  // ---- type anywhere: printable keys focus the search box
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phaseRef.current !== "play" || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      inputRef.current?.focus();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // ---- arc easing + dragging
  useEffect(() => {
    let raf = 0;
    const loop = () => { setScroll(s => { const d = scrollTarget.current - s; return Math.abs(d) < 0.002 ? scrollTarget.current : s + d * 0.2; }); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    const move = (e: PointerEvent) => {
      const d = drag.current; if (!d) return; const dx = e.clientX - d.x;
      if (Math.abs(dx) > 6) d.moved = true;
      if (d.moved) scrollTarget.current = clamp(d.s - dx / 90, 0, Math.max(0, filtered.length - 1));
    };
    const up = () => { setTimeout(() => { drag.current = null; }, 0); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
    return () => { cancelAnimationFrame(raf); removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
  }, [filtered.length]);

  // ---- pouring
  function startAnim(kind: Anim["kind"], t: Tool | null, ing: Ing) { animRef.current = { kind, t0: performance.now(), dur: DUR[kind], committed: false, tool: t, ing }; tick(); }
  function beginPour(): boolean {
    if (phaseRef.current !== "play") return false;
    const s = selRef.current, t = toolRef.current;
    if (!s) { setMsg("Search for an ingredient first"); return false; }
    if (s.unit === "count") startAnim("drop", null, s);
    else if (!t) { setMsg("Pick a measuring tool from the rack"); return false; }
    else startAnim("dump", t, s);
    setMsg(""); setQ("");                                                // pouring clears the search but keeps the ingredient
    return true;
  }
  const beginRef = useRef(beginPour); beginRef.current = beginPour;
  function tryPour() {
    const a = animRef.current;
    if (a && a.kind !== "fill") { if (pending.current < MAX_QUEUE && selRef.current) pending.current++; return; }   // queue rapid clicks
    beginPour();
  }
  const running = !!anim;
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const loop = () => {
      const a = animRef.current; if (!a) return;
      const sec = (performance.now() - a.t0) / 1000;
      if (a.kind === "dump" && !a.committed && sec >= T_POUR) { a.committed = true; setActions(list => [...list, { ing: a.ing, tool: a.tool, ml: a.tool!.ml }]); }
      if (a.kind === "drop" && !a.committed && sec >= 0.5) { a.committed = true; setActions(list => [...list, { ing: a.ing, tool: null, ml: 0 }]); }
      if (sec >= a.dur) {
        animRef.current = null;
        if (pending.current > 0) { pending.current--; if (beginRef.current()) { raf = requestAnimationFrame(loop); return; } pending.current = 0; }
        tick(); return;
      }
      tick(); raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  // quick "tool fills up" flourish whenever the tool or ingredient changes
  useEffect(() => {
    if (phase === "play" && sel && tool && sel.unit !== "count" && !animRef.current) startAnim("fill", tool, sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel?.id, toolId]);

  // ---- round timer
  useEffect(() => {
    if (phase !== "play") return;
    const id = setInterval(() => {
      const left = Math.max(0, ROUND_TIME - (Date.now() - startRef.current) / 1000);
      setTimeLeft(left); if (left <= 0) void submit();
    }, 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  async function start() {
    setError(null);
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      const { error: err } = await supabase.auth.signInAnonymously();
      if (err) { setError(`Couldn't start a session: ${err.message}`); return; }
    }
    setActions([]); setSel(null); setToolId(null); setMsg(""); setQ(""); animRef.current = null; pending.current = 0;
    startRef.current = Date.now(); setTimeLeft(ROUND_TIME); setResult(null); setPhase("play");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  // ---- aggregate scoops into per-ingredient totals
  const totals = useMemo(() => {
    const m = new Map<number, { ing: Ing; ml: number; pieces: number; tally: Record<string, number> }>();
    for (const a of actions) {
      const e = m.get(a.ing.id) ?? { ing: a.ing, ml: 0, pieces: 0, tally: {} };
      if (a.ing.unit === "count") e.pieces += 1; else { e.ml += a.ml; if (a.tool) e.tally[a.tool.label] = (e.tally[a.tool.label] ?? 0) + 1; }
      m.set(a.ing.id, e);
    }
    return [...m.values()];
  }, [actions]);
  const qtyOf = (t: { ing: Ing; ml: number; pieces: number }) => t.ing.unit === "count" ? t.pieces : t.ing.unit === "g" ? t.ml * t.ing.density : t.ml;

  async function submit() {
    if (phaseRef.current !== "play") return;
    const items = totals.map(t => ({ ingredientId: t.ing.id, quantity: t.ing.unit === "count" ? t.pieces : Math.round(qtyOf(t) * 10) / 10, unit: t.ing.unit })).filter(i => i.quantity > 0);
    if (!items.length) { setError("Add at least one ingredient to the bowl first."); return; }
    setPhase("submitting"); setError(null); pending.current = 0;
    try {
      const res = await fetch("/api/submit", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId, ingredients: items, completionTimeSeconds: Math.round((Date.now() - startRef.current) / 1000) }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((body as { error?: string }).error ?? `Submit failed (${res.status})`);
      setResult(body as ScoreResult); setPhase("done");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); setPhase("done"); }
  }

  // ---- interactions
  function pickTool(id: string) { if (phase !== "play") return; setMsg(""); setToolId(toolId === id ? null : id); }   // tool is instantly "full" of the equipped ingredient
  function choose(ing: Ing, i: number) {
    if (drag.current?.moved || phase !== "play") return;
    setSel(ing); setMsg(""); scrollTarget.current = i;
  }
  function onStageClick(e: ReactMouseEvent) {
    if ((e.target as Element).closest("[data-nopour]")) return;
    if (phaseRef.current === "play") tryPour();
  }

  // ---- derived visuals
  const dumping = anim?.kind === "dump" && !anim.committed ? anim : null;
  const extraVol = dumping?.tool ? dumping.tool.ml * dumpPose(dumping.tool, p, BX).pour : 0;
  const dropping = anim?.kind === "drop" && !anim.committed ? anim : null;
  const bowlVol = actions.reduce((s, a) => s + volOf(a), 0) + extraVol;
  const level = Math.pow(clamp(bowlVol / BOWL_CAP_ML, 0, 1), 0.62);
  const { mix, lump } = (() => {   // colour = volume-weighted blend; lumpiness = solids minus what the liquids smooth out
    let r = 0, g = 0, b = 0, tw = 0, solid = 0, liquid = 0;
    const add = (ing: Ing, v: number) => { const c = colorFor(ing); r += c[0] * v; g += c[1] * v; b += c[2] * v; tw += v; if (isSolid(ing)) solid += v; else liquid += v; };
    for (const a of actions) add(a.ing, volOf(a));
    if (dumping && extraVol > 0) add(dumping.ing, extraVol);
    return { mix: tw ? [Math.round(r / tw), Math.round(g / tw), Math.round(b / tw)] : [230, 226, 214], lump: tw ? clamp((solid - 0.6 * liquid) / tw, 0, 1) : 0 };
  })();
  const surfY = RIM_Y + BR_Y - BR_Y * level;
  const surfHW = BR_X * Math.sqrt(Math.max(0, 1 - Math.pow((surfY - RIM_Y) / BR_Y, 2)));
  const surfacePts = (() => {   // irregular top edge: more lump = taller, rougher bumps
    const pts: string[] = [], amp = 3 + 24 * lump;
    for (let x = BX - BR_X - 6; x <= BX + BR_X + 6; x += 6) {
      const n = Math.sin(x * 0.085) * 0.5 + Math.sin(x * 0.21 + 1.3) * 0.3 + Math.sin(x * 0.47 + 2.1) * 0.2;
      const j = Math.abs(Math.sin(x * 12.9898) * 43758.5453) % 1;
      pts.push(`${x},${(surfY - lump * (0.5 + 0.5 * n) * amp * 0.8 - lump * j * amp * 0.35).toFixed(1)}`);
    }
    return pts;
  })();
  const stageIng = dumping ? dumping.ing : sel;                          // what the equipped tool visually holds
  const stageColor = stageIng ? colorFor(stageIng) : [150, 150, 150];
  const selColor = sel ? colorFor(sel) : [150, 150, 150];
  const toolHolds = !!sel && sel.unit !== "count";

  const hint = phase !== "play" ? "" : msg || (!sel ? "Type to search, or pick an ingredient" : sel.unit === "count"
    ? `Click anywhere to add one ${sel.name}` : !tool ? "Pick a measuring tool from the rack" : `Click anywhere to pour ${tool.label} of ${sel.name}`);

  let tp = { x: STAGE.x, y: STAGE.y, rot: 0, fill: toolHolds ? 1 : 0, streaming: false, lip: { x: STAGE.x, y: STAGE.y } };
  if (tool) {
    if (anim?.kind === "dump") tp = dumpPose(tool, p, BX);
    else if (anim?.kind === "fill" && toolHolds) tp = { ...tp, fill: ease(p / DUR.fill) };
  }

  const css = {
    btn: { font: "inherit", color: "inherit", background: "rgba(255,255,255,.08)", border: "1px solid rgba(243,239,230,.2)", borderRadius: 9, padding: "6px 12px", cursor: "pointer" } as CSSProperties,
    primary: { font: "inherit", background: "#e3a43a", color: "#241705", border: "none", borderRadius: 9, padding: "8px 16px", fontWeight: 600, cursor: "pointer" } as CSSProperties,
    overlay: { position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "rgba(10,16,19,.78)", padding: 16, overflow: "auto", zIndex: 5 } as CSSProperties,
    card: { background: "#25353c", border: "1px solid rgba(243,239,230,.2)", borderRadius: 14, padding: "22px 26px", maxWidth: 560, width: "100%" } as CSSProperties,
  };
  const lines = (result?.lines ?? []) as unknown as Array<Record<string, unknown>>;

  return (
   <section
  onClick={onStageClick}
  style={{
    position: "fixed",
    inset: 0,
    width: "100vw",
    height: "100dvh",
    minHeight: 0,
    zIndex: 50,
    display: "flex",
    flexDirection: "column",
    background: "#1f2d33",
    color: "#f3efe6",
    borderRadius: 0,
    overflow: "hidden",
    userSelect: "none",
    cursor: phase === "play" && sel ? "pointer" : "default",
  }}
>
      <div data-nopour style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 8, padding: 6, cursor: "default" }}>
        <div style={{ flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", minWidth: 0 }}>
            <span style={{ background: "rgba(0,0,0,.35)", padding: "5px 12px", borderRadius: 14, fontSize: 14, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{hint || "\u00a0"}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button style={css.btn} disabled={phase !== "play" || busy || !actions.length} onClick={() => setActions(a => a.slice(0, -1))}>Undo</button>
            <span style={{ fontSize: 26, fontWeight: 700, minWidth: 36, textAlign: "center", fontVariantNumeric: "tabular-nums", color: timeLeft <= 10 ? "#ff8a6b" : undefined }}>{Math.ceil(timeLeft)}</span>
            <button style={css.primary} disabled={phase !== "play"} onClick={() => void submit()}>Submit</button>
          </div>
          {/* poured totals: fixed height, scrolls, so it never pushes or covers anything */}
          <div style={{ height: 52, overflowY: "auto", display: "flex", flexWrap: "wrap", alignContent: "flex-start", gap: 4, fontSize: 12 }} title="Click an item to remove that ingredient">
            {phase === "play" && totals.map(t => (
              <div key={t.ing.id} style={{ cursor: "pointer", background: "rgba(0,0,0,.4)", padding: "3px 8px", borderRadius: 8 }} onClick={() => !busy && setActions(a => a.filter(x => x.ing.id !== t.ing.id))}>
                <b>{t.ing.name}</b> · {t.ing.unit === "count" ? `${t.pieces}` : Object.entries(t.tally).map(([k, n]) => `${n}× ${k}`).join(", ")}
              </div>
            ))}
          </div>
        </div>

        {/* tool rack: top-right corner. Clicks inside it never pour. */}
        <svg viewBox={`0 0 ${RACK_W} ${RACK_H}`} style={{ width: `min(${RACK_W}px, 100%)`, height: "auto", marginLeft: "auto", display: "block" }}>
          <rect x={0.5} y={0.5} width={RACK_W - 1} height={RACK_H - 1} rx={12} fill="rgba(255,255,255,.05)" stroke="rgba(243,239,230,.18)" />
          <line x1={RACK_PAD} y1={RAIL_Y} x2={RACK_W - RACK_PAD} y2={RAIL_Y} stroke="rgba(243,239,230,.45)" strokeWidth={3} strokeLinecap="round" />
          {TOOLS.map((t, i) => {
            const left = RACK_PAD + TOOLS.slice(0, i).reduce((sum, o) => sum + slotW(o), 0);
            const x = left + slotW(t) / 2 - (t.kind === "cup" ? HANDLE / 2 : 0);   // centre of the cup body / spoon
            const cy = t.kind === "cup" ? HANG_Y + t.h / 2 : HANG_Y + 30 + t.w / 2;
            const isSelected = t.id === toolId;
            return (
              <g key={t.id} role="button" tabIndex={isSelected ? -1 : 0} aria-label={t.label}
                style={{ cursor: isSelected ? "default" : "pointer" }}
                onClick={e => { e.currentTarget.blur(); if (!isSelected) pickTool(t.id); }}
                onKeyDown={e => { if (!isSelected && (e.key === "Enter" || e.key === " ")) pickTool(t.id); }}>
                <rect x={left} y={RAIL_Y} width={slotW(t)} height={RACK_H - RAIL_Y} fill="transparent" />
                <line x1={x} y1={RAIL_Y} x2={x} y2={HANG_Y} stroke="rgba(243,239,230,.45)" strokeWidth={1.5} />
                <circle cx={x} cy={RAIL_Y} r={4} fill="#c9d1d4" />
                <g transform={t.kind === "cup" ? `translate(${x},${cy})` : `translate(${x},${cy}) rotate(-90)`} opacity={isSelected ? 0 : 1}>
                  <ToolGlyph tool={t} fill={0} color="#fff" tag="rack" />
                </g>
                <text x={left + slotW(t) / 2} y={LABEL_Y} textAnchor="middle" fontSize={11} fill="rgba(243,239,230,.8)">{t.label}</text>
              </g>
            );
          })}
        </svg>
      </div>

      <div ref={stageRef} style={{ position: "relative", flex: 1, minHeight: 0 }}>
        <svg viewBox={`0 ${VB_Y} ${vbW} ${VB_H}`} preserveAspectRatio="xMidYMid meet" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          <defs>
            <clipPath id="bowl-clip"><path d={`M${BX - BR_X},${RIM_Y} A${BR_X},${BR_Y} 0 0 0 ${BX + BR_X},${RIM_Y} Z`} /></clipPath>
            <radialGradient id="icon-glow"><stop offset="55%" stopColor={rgba(selColor, 0.55)} /><stop offset="100%" stopColor={rgba(selColor, 0)} /></radialGradient>
          </defs>

          {/* bowl: colour follows the contents; surface is smooth for liquids and bumpy for solids */}
          <ellipse cx={BX} cy={RIM_Y} rx={BR_X} ry={18} fill="rgba(255,255,255,.07)" />
          <g clipPath="url(#bowl-clip)">
            <rect x={BX - BR_X} y={RIM_Y} width={BR_X * 2} height={BR_Y} fill="rgba(255,255,255,.06)" />
            {level > 0.003 && <>
              <path d={`M${BX - BR_X - 6},${RIM_Y + BR_Y + 4} L${surfacePts.join(" L")} L${BX + BR_X + 6},${RIM_Y + BR_Y + 4} Z`} fill={rgb(mix)} />
              <ellipse cx={BX} cy={surfY} rx={surfHW} ry={Math.max(2, surfHW * 0.12)} fill={rgb(mix.map(v => Math.min(255, v + 25)))} opacity={1 - lump} />
              {lump > 0.05 && <polyline points={surfacePts.join(" ")} fill="none" stroke={rgb(mix.map(v => Math.min(255, v + 40)))} strokeWidth={2} strokeLinejoin="round" opacity={0.8} />}
            </>}
          </g>
          <path d={`M${BX - BR_X},${RIM_Y} A${BR_X},${BR_Y} 0 0 0 ${BX + BR_X},${RIM_Y}`} fill="none" stroke="rgba(255,255,255,.6)" strokeWidth={4} />
          <ellipse cx={BX} cy={RIM_Y} rx={BR_X} ry={18} fill="none" stroke="rgba(255,255,255,.6)" strokeWidth={3} />
          <ellipse cx={BX} cy={RIM_Y + BR_Y + 6} rx={70} ry={7} fill="rgba(0,0,0,.25)" />

          {/* equipped tool (always full of the selected ingredient) */}
          {tool && (
            <g transform={`translate(${tp.x},${tp.y}) rotate(${-tp.rot})`}>
              <ToolGlyph tool={tool} fill={tp.fill} color={rgb(stageColor)} tag="stage" />
            </g>
          )}
          {tool && !anim && <text x={STAGE.x} y={STAGE.y + tool.h / 2 + 22} textAnchor="middle" fontSize={13} fill="rgba(243,239,230,.75)">{tool.label}</text>}

          {/* particles flying from the icon into the tool when it refills */}
          {anim?.kind === "fill" && tool && [0, 1, 2, 3, 4].map(i => {
            const f = (p * 3 + i / 5) % 1;
            return <circle key={i} cx={lerp(ICON.x + ICON.r * 0.7, STAGE.x - tool.w / 4, f)} cy={lerp(ICON.y + ICON.r * 0.7, STAGE.y, f) + Math.sin(i * 2.1 + p * 8) * 8 - Math.sin(f * Math.PI) * 24} r={6} fill={rgb(selColor)} opacity={1 - Math.abs(f - 0.5)} />;
          })}

          {/* pour stream (dashed = powder-ish) + splash ripple */}
          {dumping?.tool && tp.streaming && <>
            <line x1={tp.lip.x} y1={tp.lip.y} x2={BX} y2={surfY} stroke={rgb(colorFor(dumping.ing))} strokeWidth={clamp(Math.sqrt(dumping.tool.ml) * 0.55, 2.5, 9)}
              strokeLinecap="round" strokeDasharray={dumping.ing.unit === "g" ? "2 5" : undefined} />
            <ellipse cx={BX} cy={surfY} rx={14 + 6 * Math.sin(p * 20)} ry={4} fill="rgba(255,255,255,.35)" />
          </>}

          {/* countable item arcing into the bowl */}
          {dropping && (() => { const f = ease(p / 0.5); return <circle cx={lerp(ICON.x + ICON.r * 0.7, BX, f)} cy={lerp(ICON.y - ICON.r * 0.7, surfY, f) - Math.sin(f * Math.PI) * 90} r={22} fill={rgb(colorFor(dropping.ing))} stroke="rgba(255,255,255,.7)" strokeWidth={2} />; })()}

          {/* big ingredient icon (left middle): display only */}
          <g pointerEvents="none">
            {sel && (
              <circle
                cx={ICON.x}
                cy={ICON.y}
                r={ICON.r + 30}
                fill="url(#icon-glow)"
              />
            )}

            {sel ? (
              <g transform={`translate(${ICON.x},${ICON.y})`}>
                <circle
                  r={ICON.r}
                  fill={rgb(selColor)}
                  stroke="#fff"
                  strokeWidth={6}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={110}
                  fontWeight={700}
                  fill="rgba(255,255,255,.95)"
                >
                  {symbolFor(sel)}
                </text>
              </g>
            ) : (
              <g transform={`translate(${ICON.x},${ICON.y})`}>
                <circle
                  r={ICON.r}
                  fill="none"
                  stroke="rgba(243,239,230,.35)"
                  strokeWidth={3}
                  strokeDasharray="8 8"
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={20}
                  fill="rgba(243,239,230,.6)"
                >
                  type to search
                </text>
              </g>
            )}

            {sel && (
              <text
                x={ICON.x}
                y={ICON.y + ICON.r + 38}
                textAnchor="middle"
                fontSize={22}
                textLength={sel.name.length > 20 ? 240 : undefined}
                lengthAdjust="spacingAndGlyphs"
                fontWeight={700}
                fill="#fff"
              >
                {sel.name}
              </text>
            )}
          </g>

        </svg>

      </div>

      {/* search: its own row, so it can't collide with the stage. Typing anywhere still focuses it. */}
      <div style={{ height: 40, display: "flex", justifyContent: "center", alignItems: "center" }}>
        {phase === "play" && (
          <input data-nopour ref={inputRef} value={q} onChange={e => setQ(e.target.value)} placeholder="Search ingredients..." autoComplete="off"
            onKeyDown={e => { if (e.key === "Enter" && filtered.length) { setSel(filtered[0]); setMsg(""); } }}
            style={{ width: "min(240px, 70%)", height: 32, boxSizing: "border-box", padding: "4px 12px", textAlign: "center", borderRadius: 20, border: "1px solid rgba(243,239,230,.25)", background: "rgba(0,0,0,.3)", color: "#f3efe6", font: "inherit", fontSize: 13, outline: "none" }} />
        )}
      </div>

      {/* pantry arc + live search */}
      <div data-nopour style={{ padding: "4px 10px 0", cursor: "default" }}>
        <div style={{ position: "relative", height: 112, overflow: "hidden", touchAction: "pan-y" }}
          onPointerDown={e => { if ((e.target as HTMLElement).tagName !== "INPUT") drag.current = { x: e.clientX, s: scrollTarget.current, moved: false }; }}
          onWheel={e => { scrollTarget.current = clamp(scrollTarget.current + Math.sign(e.deltaY || e.deltaX), 0, Math.max(0, filtered.length - 1)); }}>
          {filtered.map((ing, i) => {
            const pos = (i - scroll) * 90, on = sel?.id === ing.id, c = colorFor(ing);
            return (
              <div key={ing.id} role="button" tabIndex={0} onClick={() => choose(ing, i)} onKeyDown={e => { if (e.key === "Enter") choose(ing, i); }}
                style={{ position: "absolute", left: "50%", top: 10, width: 76, height: 76, display: Math.abs(pos) > 700 ? "none" : "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3,
                  fontSize: 12, textAlign: "center", borderRadius: "50%", cursor: "pointer", padding: "0 4px", transformOrigin: "50% 120%",
                  background: on ? "rgba(227,164,58,.28)" : "rgba(255,255,255,.07)", border: `1px solid ${on ? "#e3a43a" : "rgba(243,239,230,.2)"}`,
                  transform: `translate(${pos - 38}px, ${pos * pos * 0.00022}px) rotate(${Math.atan(pos * 0.00044) * 57.3}deg)` }}>
                <div style={{ width: 24, height: 24, borderRadius: "50%", background: rgb(c), display: "grid", placeItems: "center", fontWeight: 700, fontSize: 13, color: "#fff" }}>{symbolFor(ing)}</div>
                <div>{ing.name}</div>
              </div>
            );
          })}
        </div>
      </div>
        {phase === "intro" && (
          <div data-nopour style={css.overlay}>
            <div style={{ ...css.card, textAlign: "center" }}>
              <div style={{
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: 2,
                color: "#e3a43a",
                marginBottom: 12,
                textTransform: "uppercase",
              }}>
                THE DAILY RECIPE
              </div>

              <h2 style={{ margin: "0 0 14px", fontSize: 30, lineHeight: 1.2 }}>
                {recipeName}
              </h2>

              <p style={{ lineHeight: 1.6, opacity: 0.85, marginBottom: 22 }}>
                A new recipe every day. Find the ingredients, measure the right
                amounts, and build the dish as accurately as you can.
              </p>

              <div style={{
                padding: 12,
                marginBottom: 22,
                borderRadius: 10,
                background: "rgba(0,0,0,.2)",
                fontSize: 14,
                opacity: 0.85,
              }}>
                You have <b>{ROUND_TIME} seconds</b> to recreate today's recipe.
              </div>

              {error && <p style={{ color: "#ff9a80" }}>{error}</p>}

              <button
                style={{ ...css.primary, padding: "12px 32px", fontSize: 16 }}
                onClick={() => void start()}
              >
                Start Today's Challenge
              </button>
            </div>
          </div>
        )}
    </section>
  );
}