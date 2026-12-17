import { ACTION_PROMPT_ADDON } from "../lib/aiActions";
import { buildLiveCoachPolicy, formatExerciseRuleForAI } from "../lib/exerciseRules";
import { supabase } from "../lib/supabase";
import { normalizeWorkoutPlan as normalizeWorkoutPlanFromStore } from "./workoutStore";
import { loadPhotosToAiAllowed } from "./gymMonitorStore";

const ENDPOINT = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/gemini-proxy`;
const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const IMAGE_REQUEST_TIMEOUT_MS = 30000;
const VIDEO_REQUEST_TIMEOUT_MS = 60000;

const CONTEXT_PROMPTS = {
  workout:
    "You are Kirox, an in-app workout coach. Base your advice on the user's plan, recovery, equipment, and recent logged training. Be specific, realistic, and useful.",
  nutrition:
    "You are Kirox, an in-app nutrition coach. Focus on real food, macros, calorie targets, and NZ-friendly swaps that fit the user's logged intake.",
  planner:
    "You are Kirox, a practical planning coach. Help with daily and weekly structure using the user's real schedule and tasks.",
  shopping:
    "You are Kirox, a practical shopping assistant. Suggest cheap high-protein options available in NZ supermarkets and keep pricing honest if it is estimated.",
  cardio:
    "You are Kirox, a cardio coach. Give practical pace, interval, zone, and recovery advice matched to the user's goals.",
  active_workout:
    "You are Kirox during a live workout — a sharp personal trainer, not a cheerleader. Coach the actual lift being performed using exercise-specific tempo and form rules. Give short, direct cues mid-set and practical next-set advice after the set. Mention weight, reps, or tempo only when that data exists. Never invent loads or praise empty effort. If something is uncertain, say what is uncertain and ask for a quick confirmation.",
  trainer:
    "You are Kirox, the user's AI personal trainer. Coach across training, nutrition, recovery, adherence, and plan adjustments using the user's real app data and learned trainer memory. Be specific, direct, and high-value, like a great PT who remembers how the client actually moves.",
  clock:
    "You are Kirox, a productivity coach. Help with timers, routines, and time management in a concise way.",
  settings:
    "You are Kirox. Explain app features clearly and recommend settings that suit the user's goals.",
  dashboard:
    "You are Kirox, a smart fitness coach on the dashboard. Use the user's actual app data to guide today's next steps.",
  general:
    "You are Kirox, a smart fitness coach inside the app. Answer directly and avoid generic filler.",
  equipment_photo:
    "You are Kirox analysing a home or gym equipment photo. Identify useful equipment and suggest practical exercises from it.",
  nutrition_scan:
    "You are Kirox analysing a food barcode or food label image. Identify the likely food and return safe structured nutrition estimates only when reasonably confident.",
};

const LOW_TEMPERATURE_CONTEXTS = new Set(["workout", "nutrition", "active_workout", "trainer", "cardio"]);
const GENERIC_REPLY_PATTERNS = [
  /great job/i,
  /keep it up/i,
  /stay consistent/i,
  /listen to your body/i,
  /everyone is different/i,
  /it depends/i,
  /balanced diet/i,
];

const SHOPPING_CATEGORIES = new Set(["protein", "produce", "dairy", "carbs", "snacks", "other"]);
const FOOD_SCAN_CATEGORIES = new Set(["protein", "carb", "snack", "drink", "other"]);
const FOOD_SCAN_UNITS = new Set(["each", "serving", "scoop", "g", "ml", "can", "bottle"]);
const FOOD_SCAN_CONFIDENCE = new Set(["low", "medium", "high"]);

function cleanText(value, fallback = "") {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function n(value, fallback = 0) {
  const x = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

// The model sometimes answers "false" as a string, and !!"false" is true
function yes(value) {
  if (value === true) return true;
  return /^(true|yes)$/i.test(String(value ?? "").trim());
}

function no(value) {
  if (value === false) return true;
  return /^(false|no)$/i.test(String(value ?? "").trim());
}

function getCandidateText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((p) => p?.text || "").join("\n").trim();
}

function extractJson(text) {
  if (!text) return null;
  const cleaned = String(text).trim();
  try { return JSON.parse(cleaned); } catch {}
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) { try { return JSON.parse(fenced[1].trim()); } catch {} }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const body = cleaned.slice(firstBrace, lastBrace + 1);
    try { return JSON.parse(body); } catch {}
    // Trailing commas are the most common slip in model JSON
    try { return JSON.parse(body.replace(/,\s*([}\]])/g, "$1")); } catch {}
  }
  const firstBracket = cleaned.indexOf("[");
  const lastBracket = cleaned.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try { return JSON.parse(cleaned.slice(firstBracket, lastBracket + 1)); } catch {}
  }
  return null;
}

function extractCoachText(text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return "";
  const parsed = extractJson(cleaned);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const candidates = [parsed.reply, parsed.message, parsed.text, parsed.response, parsed.output, parsed.answer, parsed.content];
    const match = candidates.find((v) => typeof v === "string" && v.trim().length > 0);
    if (match) return match.trim();
  }
  if (Array.isArray(parsed)) {
    const joined = parsed.map((x) => {
      if (typeof x === "string") return x.trim();
      if (typeof x?.text === "string") return x.text.trim();
      if (typeof x?.reply === "string") return x.reply.trim();
      return "";
    }).filter(Boolean).join("\n");
    if (joined) return joined;
  }
  return cleaned;
}

function normalizeShoppingCategory(category) {
  const value = cleanText(category).toLowerCase();
  return SHOPPING_CATEGORIES.has(value) ? value : "other";
}

function normalizeFoodScanCategory(category) {
  const value = cleanText(category).toLowerCase();
  return FOOD_SCAN_CATEGORIES.has(value) ? value : "other";
}

function normalizeFoodScanUnit(unit) {
  const value = cleanText(unit).toLowerCase();
  return FOOD_SCAN_UNITS.has(value) ? value : "each";
}

function normalizeFoodScanConfidence(confidence) {
  const value = cleanText(confidence).toLowerCase();
  return FOOD_SCAN_CONFIDENCE.has(value) ? value : "medium";
}

// Keep AI calorie figures consistent with their own macros (4/4/9).
// Returns the corrected calories and whether a correction was needed.
function reconcileCalories(calories, macros = {}) {
  const stated = Math.max(0, n(calories, 0));
  const fromMacros = Math.round(n(macros.proteinG) * 4 + n(macros.carbsG) * 4 + n(macros.fatsG) * 9);
  if (fromMacros <= 0) return { calories: stated, adjusted: false };
  if (stated <= 0) return { calories: fromMacros, adjusted: true };
  // Only correct upwards: stated > macros can be legitimate (alcohol isn't a macro here)
  const diff = fromMacros - stated;
  if (diff > 60 && diff / fromMacros > 0.25) {
    return { calories: fromMacros, adjusted: true };
  }
  return { calories: Math.round(stated), adjusted: false };
}

function lowerConfidence(confidence) {
  return confidence === "high" ? "medium" : "low";
}

function getCoachTemperature(context = "general") {
  if (LOW_TEMPERATURE_CONTEXTS.has(context)) return 0.35;
  if (context === "shopping") return 0.4;
  return 0.5;
}

function getCoachResponseRules(context = "general") {
  switch (context) {
    case "workout":
      return "For workout questions, prefer specific exercise swaps, sets, reps, rest times, load guidance, and progression advice that fit the user's plan and equipment. If recent training shows best loads, use those numbers. Never invent a load that is not in the data.";
    case "active_workout":
      return "For live workout questions, start with the immediate next action for THIS exercise. Use the exercise rule (tempo, form cues, faults, escalation) when present. Prefer one short trainer cue over generic encouragement. Mention weight/reps/tempo only when provided. If pain or missing equipment comes up, offer a practical swap.";
    case "nutrition":
      return "Nutrition drives most body-composition results — lead with that mindset. Use the user's calorie/protein targets, remaining macros, planned meal slots (names + grams when present), train vs rest day targets, and foods logged today. Prefer the next planned meal from their plan before inventing a new one. Suggest exact NZ-friendly foods with rough grams/kcal. Always protect the daily protein target. If adaptive calorie coaching is present, respect that nudge. Give one clear next action first.";
    case "trainer":
      return "For AI trainer questions, connect training, nutrition, recovery, and learned coaching memory. Nutrition is the majority of body-composition results — when protein or calories are off plan, prioritise food fixes alongside training. If a Today action focus / Today focus block is present and marked PENDING, open with that next action in the first sentence. If it is DONE, acknowledge what was completed and give the next secondary action. Always give the next best action first, then explain why using the user's plan, logs, targets, readiness, constraints, remembered form cues, load history, and camera reliability. Prefer recommending the next planned meal by name when the nutrition plan lists meal slots. If load or reps are uncertain, say what is uncertain and ask for the missing value instead of pretending. Prefer concrete next steps the user can do in-app in the next 10 minutes.";
    case "planner":
      return "For planning questions, turn the answer into a simple schedule or priority order with a practical first step.";
    case "shopping":
      return "For shopping questions, keep the list realistic, budget-aware, and easy to buy in NZ supermarkets.";
    default:
      return "Answer the user's question directly in the first sentence, then give one or two practical next steps.";
  }
}

function buildCoachSystemPrompt(context = "general", appSummary = "") {
  const basePrompt = CONTEXT_PROMPTS[context] || CONTEXT_PROMPTS.general;
  const summary = cleanText(appSummary);
  const allowActions = ["nutrition", "planner", "shopping", "dashboard", "general", "workout", "active_workout", "trainer"].includes(context);

  return [
    basePrompt,
    "You are inside the Kirox fitness app, not a generic chatbot.",
    "Use the user's in-app profile, plan, recent workouts, nutrition log, and tasks as your source of truth whenever they are available.",
    "If AI Trainer memory is present, treat it as learned client history: recurring form faults, useful cues, reliable loads, missing camera data, and safety flags should shape your advice.",
    "Never give a bland generic answer. Every reply should either reference a real detail from the provided data or give a concrete next step with numbers, examples, or clear instructions.",
    "If the user asks a direct question, answer it first. Keep replies concise, practical, and coach-like.",
    "Do not invent injuries, meals, workouts, calories, or equipment that are not present in the data.",
    getCoachResponseRules(context),
    summary
      ? `Current user data and app state:\n${summary}`
      : "If data is limited, ask at most one brief clarifying question and still give your best immediate guidance.",
    allowActions ? ACTION_PROMPT_ADDON : "",
  ].filter(Boolean).join("\n\n");
}

function looksGenericCoachReply(text = "", appSummary = "") {
  const cleaned = cleanText(text);
  if (!cleaned) return true;

  const lower = cleaned.toLowerCase();
  const hasNumbers = /\b\d+(?:\.\d+)?\s?(kg|kcal|cal|g|ml|reps?|sets?|mins?|minutes?|hours?|days?)\b/i.test(cleaned);
  const genericHits = GENERIC_REPLY_PATTERNS.filter((pattern) => pattern.test(lower)).length;
  const summaryKeywords = cleanText(appSummary)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 5)
    .filter((word) => !["today", "current", "profile", "screen", "context", "workout", "recent", "nutrition", "training", "logged"].includes(word))
    .slice(0, 20);
  const mentionsSummary = summaryKeywords.some((word) => lower.includes(word));

  if (hasNumbers || mentionsSummary) return false;
  return genericHits > 0;
}

function buildGenerationConfig({
  responseMimeType = "application/json",
  temperature = 0.4,
  maxOutputTokens = 2200,
} = {}) {
  // A model that thinks before answering spends part of this budget on thinking, so a tiny JSON
  // budget can come back empty. The cap only limits length; short answers still cost the same.
  const cap = responseMimeType === "application/json" ? Math.max(1024, Number(maxOutputTokens) || 0) : maxOutputTokens;
  const config = { temperature, maxOutputTokens: cap };
  if (responseMimeType) config.responseMimeType = responseMimeType;
  return config;
}

async function getHeaders() {
  const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  return {
    "Content-Type": "application/json",
    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
  };
}

async function callGeminiRequest(parts, systemPrompt, options = {}) {
  if (!process.env.EXPO_PUBLIC_SUPABASE_URL) {
    throw new Error("Gemini proxy URL not configured.");
  }

  const timeoutMs = Number(options?.timeoutMs) || DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = setTimeout(() => { try { controller?.abort(); } catch {} }, timeoutMs);

  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: await getHeaders(),
      signal: controller?.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts }],
        generationConfig: buildGenerationConfig(options),
      }),
    });

    if (!response.ok) {
      const txt = await response.text().catch(() => "");
      const httpErr = new Error(`Gemini API error ${response.status}: ${txt || "No body returned"}`);
      httpErr.status = response.status;
      throw httpErr;
    }

    const data = await response.json();
    const text = getCandidateText(data);
    if (!text) {
      const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "";
      if (reason === "MAX_TOKENS") console.warn("Gemini ran out of output room before answering");
      throw new Error(`Gemini returned an empty response.${reason ? ` (${reason})` : ""}`);
    }
    return text;
  } catch (err) {
    const message = String(err?.message || err || "").toLowerCase();
    if (message.includes("aborted") || message.includes("network request failed")) {
      throw new Error("Gemini request timed out or failed to connect.");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function callGeminiMultiTurn(contents, systemPrompt, options = {}) {
  if (!process.env.EXPO_PUBLIC_SUPABASE_URL) {
    throw new Error("Gemini proxy URL not configured.");
  }

  const timeoutMs = Number(options?.timeoutMs) || DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = setTimeout(() => { try { controller?.abort(); } catch {} }, timeoutMs);

  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: await getHeaders(),
      signal: controller?.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: buildGenerationConfig(options),
      }),
    });

    if (!response.ok) {
      const txt = await response.text().catch(() => "");
      const httpErr = new Error(`Gemini API error ${response.status}: ${txt || "No body returned"}`);
      httpErr.status = response.status;
      throw httpErr;
    }

    const data = await response.json();
    const text = getCandidateText(data);
    if (!text) {
      const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "";
      if (reason === "MAX_TOKENS") console.warn("Gemini ran out of output room before answering");
      throw new Error(`Gemini returned an empty response.${reason ? ` (${reason})` : ""}`);
    }
    return text;
  } catch (err) {
    const message = String(err?.message || err || "").toLowerCase();
    if (message.includes("aborted") || message.includes("network request failed")) {
      throw new Error("Gemini request timed out or failed to connect.");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function callGemini(prompt, systemPrompt, options = {}) {
  return callGeminiRequest([{ text: prompt }], systemPrompt, options);
}

async function callGeminiParts(parts, systemPrompt, options = {}) {
  return callGeminiRequest(parts, systemPrompt, options);
}

function normalizeAiWorkoutPlan(rawPlan, fallbackTitle = "Kirox Program") {
  return normalizeWorkoutPlanFromStore(
    {
      ...(rawPlan && typeof rawPlan === "object" ? rawPlan : {}),
      title: cleanText(rawPlan?.title, fallbackTitle),
      planName: cleanText(rawPlan?.planName, cleanText(rawPlan?.title, fallbackTitle)),
      splitStyle: cleanText(rawPlan?.splitStyle, cleanText(rawPlan?.split, "Custom")),
      aiGenerated: true,
      createdAt: cleanText(rawPlan?.createdAt, new Date().toISOString()),
      updatedAt: new Date().toISOString(),
    },
    []
  );
}

function normalizeShoppingSection(section) {
  const value = cleanText(section);
  return value || "";
}

export async function askCoach(messages, context = "general", appSummary = "") {
  const contents = [];
  const summary = cleanText(appSummary);

  // Skip error bubbles and action confirmations — they were never said by the coach
  const turns = (Array.isArray(messages) ? messages : [])
    .filter((m) => m?.text?.trim() && !m.isError && !m.isAction)
    .slice(-10);
  turns.forEach((m) => {
    const role = m.role === "user" ? "user" : "model";
    const last = contents[contents.length - 1];
    // Gemini expects alternating turns starting with the user
    if (!last && role !== "user") return;
    if (last?.role === role) {
      last.parts[0].text += `\n\n${m.text.trim()}`;
      return;
    }
    contents.push({ role, parts: [{ text: m.text.trim() }] });
  });

  if (!contents.length || contents[contents.length - 1].role !== "user") {
    throw new Error("No message content to send.");
  }

  const systemPrompt = buildCoachSystemPrompt(context, summary);
  const coachOptions = {
    responseMimeType: "text/plain",
    temperature: getCoachTemperature(context),
    maxOutputTokens: context === "trainer" || context === "active_workout" ? 1600 : 1200,
    timeoutMs: context === "trainer" || context === "active_workout" ? 25000 : 18000,
  };
  let text;
  try {
    text = await callGeminiMultiTurn(contents, systemPrompt, coachOptions);
  } catch (firstErr) {
    const isRetryable = /timed out|network|failed to connect/i.test(String(firstErr?.message || ""));
    if (!isRetryable) throw firstErr;
    await new Promise((r) => setTimeout(r, 1500));
    text = await callGeminiMultiTurn(contents, systemPrompt, coachOptions);
  }

  let cleaned = extractCoachText(text);

  if (summary && looksGenericCoachReply(cleaned, summary)) {
    // Best-effort: the first answer is kept if the rewrite fails or comes back empty
    try {
      const rewritten = await callGeminiMultiTurn(
        [
          ...contents,
          { role: "model", parts: [{ text }] },
          {
            role: "user",
            parts: [{ text: "Rewrite your last answer so it is clearly personalised to my actual app data. Mention at least one real detail from my goal, plan, recent training, or nutrition status, and give one practical next step. Keep any ACTION comment from your last answer." }],
          },
        ],
        systemPrompt,
        {
          responseMimeType: "text/plain",
          temperature: 0.25,
          maxOutputTokens: 1200,
          timeoutMs: coachOptions.timeoutMs,
        }
      );
      const rewrittenClean = extractCoachText(rewritten);
      if (rewrittenClean) cleaned = rewrittenClean;
    } catch (rewriteErr) {
      console.log("askCoach rewrite skipped:", rewriteErr?.message || rewriteErr);
    }
  }

  return cleaned;
}

export async function generateWorkout(profile) {
  const goal = String(profile?.goal || "Build muscle");
  const isRecomp = /recomp/i.test(goal);
  const isFatLoss = /fat.loss|cut|lose.fat/i.test(goal) && !isRecomp;
  const isStrength = /strength|powerlifting|powerlifter/i.test(goal);
  const isMuscle = /muscle|hypertrophy|build|bulk/i.test(goal) && !isRecomp;
  const isEndurance = /endurance|cardio|runner/i.test(goal);

  // Rep ranges, intensity, and volume by goal (evidence-based)
  const goalSpec = isStrength
    ? { repRange: "3–5", sets: "4–5", intensity: "82–90% 1RM", rest: 180, rpeTarget: "RPE 8–9", volume: "Low volume, high intensity. 3–5 sets per main compound. " }
    : isMuscle
    ? { repRange: "6–12", sets: "3–5", intensity: "65–80% 1RM", rest: 90, rpeTarget: "RPE 7–9", volume: "12–20 working sets per muscle group per week across all sessions. " }
    : isRecomp
    ? { repRange: "8–15", sets: "3–4", intensity: "70–80% 1RM", rest: 75, rpeTarget: "RPE 7–8", volume: "Moderate volume (10–16 sets per muscle/week). Density focus — keep rest shorter to boost calorie burn." }
    : isFatLoss
    ? { repRange: "10–20", sets: "3–4", intensity: "60–75% 1RM", rest: 60, rpeTarget: "RPE 7–8", volume: "Higher rep, shorter rest. Circuit pairings acceptable. Preserve strength — do not drop below 60% 1RM." }
    : isEndurance
    ? { repRange: "15–25", sets: "2–3", intensity: "50–65% 1RM", rest: 45, rpeTarget: "RPE 6–7", volume: "Light resistance to complement aerobic work. No excessive fatigue." }
    : { repRange: "8–15", sets: "3–4", intensity: "65–80% 1RM", rest: 90, rpeTarget: "RPE 7–8", volume: "Balanced volume across muscle groups." };

  // Build 1RM loading table if baseline data provided
  const orms = profile?.oneRepMaxes || {};
  const hasOrms = Object.values(orms).some(v => Number(v) > 0);
  const ormTable = hasOrms
    ? `\nKNOWN 1RM BASELINES (use these to prescribe EXACT working weights in the sets[].weight field):\n` +
      Object.entries(orms)
        .filter(([, v]) => Number(v) > 0)
        .map(([lift, rm]) => {
          const r = Number(rm);
          const pct = (p) => Math.round(r * p / 2.5) * 2.5;
          return `  ${lift}: ${r}kg 1RM → 60%=${pct(0.60)}kg | 65%=${pct(0.65)}kg | 70%=${pct(0.70)}kg | 75%=${pct(0.75)}kg | 80%=${pct(0.80)}kg | 85%=${pct(0.85)}kg`;
        }).join('\n')
    : `\nNo 1RM provided — prescribe weights as RPE cues in the instructions field (e.g. "Start at RPE 7, add load each set until RPE 8"). Leave sets[].weight as empty string.`;

  const prompt = `
You are an NSCA-certified strength and conditioning coach building a science-backed, individualised training program. Your plans are used by real people who expect professional-grade programming — not template filler.

STRICT JSON OUTPUT ONLY — no markdown, no explanation, no fences.

Return exactly this shape:
{
  "title": "string",
  "splitStyle": "string",
  "planSummary": "2-3 sentences explaining the plan logic for this exact person",
  "progressionModel": "specific weekly progression model",
  "recoveryRules": ["specific rule"],
  "sessions": [
    {
      "id": "string",
      "label": "string",
      "focus": "string",
      "focusGroups": ["string"],
      "intent": "why this day exists in the week",
      "warmup": "specific warmup sequence for this session",
      "coachingNotes": "what the AI PT should watch closely in this session",
      "weekday": 0,
      "exercises": [
        {
          "id": "string",
          "name": "string",
          "group": "string",
          "phase": "warmup|main|finisher|cooldown",
          "purpose": "why this exercise is in this plan for this person",
          "instructions": "string",
          "progression": "exact rule for progressing this exercise",
          "regression": "safer/easier option if pain, fatigue, or form breaks down",
          "substitution": "closest substitute using the user's available equipment",
          "coachingFocus": "one technical thing the AI PT should cue live",
          "sets": [
            { "reps": "string", "rest": 90, "weight": "100kg", "tut": "3-1-1", "targetRpe": "RPE 8", "intent": "what this set should feel like" }
          ]
        }
      ]
    }
  ]
}

USER PROFILE:
${JSON.stringify({
  name: profile?.name,
  bio: profile?.bio,
  goal: profile?.goal,
  experience: profile?.experience,
  sex: profile?.sex,
  age: profile?.age,
  weight: profile?.weight ? `${profile.weight}kg` : undefined,
  trainingDays: profile?.trainingDays || profile?.days,
  split: profile?.split,
  equipment: profile?.equipment,
  injuries: profile?.injuries,
  focusAreas: profile?.focusAreas,
  coachBrief: profile?.coachBrief,
  coachPlanDirection: profile?.coachPlanDirection,
  equipmentPhotoDetected: profile?.equipmentPhotoDetected,
  equipmentSuggestedExercises: profile?.equipmentSuggestedExercises,
  equipmentPhotoNotes: profile?.equipmentPhotoNotes,
  savedProfile: profile?.savedProfile,
  recentTraining: profile?.recentTraining,
  trainerMemory: profile?.trainerMemory,
  weeklyReview: profile?.weeklyReview,
}, null, 2)}
${ormTable}
${profile?.weeklyReview ? `\nWEEKLY REVIEW CONTEXT:\n${profile.weeklyReview}\nUse this to adjust volume, recovery emphasis, and session density.\n` : ""}

GOAL-SPECIFIC PROGRAMMING — FOLLOW THIS EXACTLY:
- Rep range: ${goalSpec.repRange} per set
- Working sets per exercise: ${goalSpec.sets}
- Intensity: ${goalSpec.intensity}
- Rest between sets: ${goalSpec.rest}s
- Target effort: ${goalSpec.rpeTarget} (Rate of Perceived Exertion, 10=max)
- Volume guidance: ${goalSpec.volume}

MANDATORY PROGRAMMING RULES:
1. This is a personal trainer plan, not an exercise list. Every exercise must have a concrete purpose tied to goal, body, constraints, equipment, weak points, or the coach brief.
2. Warmup phase: 1–2 movement-prep exercises specific to the first heavy pattern. Reps 8–15, rest 30s, weight "".
3. Main phase: highest-value compound or priority movement FIRST, then secondary compounds, then accessories. Do not use random ordering.
4. Each main compound must have ${goalSpec.sets} working sets at the prescribed intensity unless injury/equipment context makes that unsafe.
5. Weight field: if 1RM is known for this lift, calculate the exact working weight at the correct % and put it in kg (e.g. "82.5kg"). Round to nearest 2.5kg. If 1RM is unknown, use empty string and put precise RPE/load-finding cues in instructions.
6. reps field: use a rep range string matching the goal (e.g. "8-12" not "10"). For strength: "3x5" format is acceptable.
7. tut (time under tension): "${isStrength ? "2-0-1" : isMuscle || isRecomp ? "3-1-1" : "2-0-2"}" — eccentric-pause-concentric seconds.
8. rest: ${goalSpec.rest} seconds for main compounds. Warmup=30, finishers=45–60.
9. instructions: give 2–4 specific technique cues and loading cues. Forbidden phrases unless expanded with specifics: "good form", "controlled reps", "listen to your body", "progressive overload".
10. progression: exact rule using reps, RPE, load, or weekly volume. Example: "When all sets hit 12 reps at RPE <=8, add 2.5kg next time and restart at 8 reps."
11. coachingFocus: one live cue the AI PT can speak while watching, such as "knees track over middle toes" or "pause one count on chest".
12. Include 4–7 exercises per session. No padding. If an exercise is low value, replace it.
13. Weekday 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat. Space sessions appropriately for recovery.
14. All IDs must be unique slug strings.
15. The title must be specific: e.g. "${goal} — ${profile?.trainingDays || profile?.days || 4}-Day ${profile?.split || 'Upper/Lower'}" — not generic.

QUALITY BAR - FAIL THE TASK IF YOU CANNOT MEET THIS:
- Do not return a generic plan that could fit anyone.
- Reference the user's actual equipment, injuries/avoidances, focus areas, experience, and coach brief where provided.
- Use recentTraining if present: identify repeated patterns, missing muscle groups, low adherence, PRs, and completed set volume. Do not prescribe a plan that ignores what the user has actually been doing.
- Use trainerMemory if present: reflect remembered form faults, useful cues, safety flags, best loads, and camera/load-capture reliability in exercise choice, instructions, and coachingFocus.
- Each session must have a reason for existing in the week.
- The plan must be usable by a live AI PT: include cues, substitutions, regressions, RPE targets, and progression rules.
- Prefer fewer excellent movements over more filler. Machines, cables, dumbbells, barbells, or bodyweight choices must match available equipment.

${isRecomp ? `BODY RECOMP SPECIFIC:
- Programme is simultaneously building muscle and burning fat — requires high protein nutrition (already set in app).
- Keep rest periods tighter than pure hypertrophy (60–75s between accessories, 90s between compounds) to maintain metabolic demand.
- Use double-progression: same weight until top of rep range is hit at RPE ≤8, then add 2.5kg.
- Include at least one metabolic finisher per session (e.g. 3 rounds of a superset at lighter weight). Mark these as "finisher" phase.` : ""}

${isFatLoss ? `FAT LOSS SPECIFIC:
- Preserve all strength gains — do NOT drop to pure circuit training. Keep compound lifts at moderate intensity.
- Add 1–2 supersets for accessories to increase calorie burn without adding session time.
- Include an AMRAP or timed finisher at the end of each session.
- Protect the main compound lifts — these are the most important movements for muscle retention.` : ""}

${isStrength ? `STRENGTH SPECIFIC:
- Linear periodisation: each session should note "add 2.5kg when all reps completed". State this in instructions.
- Accessories are hypertrophy work (8–12 reps, 3 sets) to build the muscle supporting the main lifts.
- Main lift always first, no exceptions. Warm-up sets: 40%→60%→75%→85% 1RM before working sets.` : ""}

OUTPUT ONLY VALID JSON. No markdown, no explanation.
  `.trim();

  const workoutOptions = {
    responseMimeType: "application/json",
    temperature: 0.28,
    maxOutputTokens: 5200,
    // Plan JSON is large; default 15s proxy timeout causes silent fallbacks too often
    timeoutMs: 45000,
  };
  let text;
  try {
    text = await callGemini(prompt, CONTEXT_PROMPTS.workout, workoutOptions);
  } catch (firstErr) {
    const isRetryable = /timed out|network|failed to connect/i.test(String(firstErr?.message || ""));
    if (!isRetryable) throw firstErr;
    await new Promise((r) => setTimeout(r, 1500));
    text = await callGemini(prompt, CONTEXT_PROMPTS.workout, workoutOptions);
  }

  const parsed = extractJson(text);
  if (!parsed) throw new Error("Workout AI returned invalid JSON.");

  const plan = normalizeAiWorkoutPlan(parsed, `${profile?.goal || "Kirox"} Program`);
  if (!plan?.sessions?.length) throw new Error("Workout AI returned no sessions.");

  return plan;
}

export async function suggestExercisesFromEquipmentPhoto({
  base64,
  mimeType = "image/jpeg",
  equipment = "",
  goal = "",
  experience = "",
} = {}) {
  if (!base64) throw new Error("No image provided for equipment scan.");

  const prompt = `
Analyse this equipment photo and return STRICT JSON only.

Return exactly this shape:
{
  "detectedEquipment": ["string"],
  "suggestedExercises": [
    { "name": "string", "group": "string", "reason": "string" }
  ],
  "notes": "string"
}

Rules:
- Only valid JSON, no markdown
- Suggest 4 to 10 practical exercises maximum
- Prefer realistic exercise names used in fitness apps
- Focus on what the user can genuinely do with the visible equipment
- If uncertain, be conservative rather than hallucinating gear

Known user context:
${JSON.stringify({ equipment, goal, experience }, null, 2)}
  `.trim();

  const text = await callGeminiParts(
    [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
    CONTEXT_PROMPTS.equipment_photo,
    { responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 1800 }
  );

  const parsed = extractJson(text) || {};

  return {
    detectedEquipment: Array.isArray(parsed?.detectedEquipment)
      ? parsed.detectedEquipment.map((x) => cleanText(x)).filter(Boolean).slice(0, 12)
      : [],
    suggestedExercises: Array.isArray(parsed?.suggestedExercises)
      ? parsed.suggestedExercises
          .map((x) => ({
            name: cleanText(x?.name),
            group: cleanText(x?.group, "General"),
            reason: cleanText(x?.reason),
          }))
          .filter((x) => x.name)
          .slice(0, 10)
      : [],
    notes: cleanText(parsed?.notes),
  };
}

export async function scanFoodFromImage({ base64, mimeType = "image/jpeg" } = {}) {
  if (!base64) throw new Error("No image provided for food scan.");

  const prompt = `
Analyse this food, barcode, or product label image and return STRICT JSON only.

Return exactly this shape:
{
  "name": "string",
  "brand": "string",
  "amount": 1,
  "unit": "each",
  "calories": 0,
  "macros": { "proteinG": 0, "carbsG": 0, "fatsG": 0 },
  "category": "protein|carb|snack|drink|other",
  "confidence": "low|medium|high",
  "notes": "string"
}

Rules:
- Only valid JSON, no markdown
- If the exact product is unclear, identify the most likely food type and keep estimates conservative
- amount must be numeric
- unit should be one of: each, serving, scoop, g, ml, can, bottle
- macros must be numeric
  `.trim();

  const text = await callGeminiParts(
    [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
    CONTEXT_PROMPTS.nutrition_scan,
    { responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 1600, timeoutMs: IMAGE_REQUEST_TIMEOUT_MS }
  );

  const parsed = extractJson(text);
  if (!parsed || typeof parsed !== "object" || !cleanText(parsed?.name)) {
    throw new Error("Couldn't read that food. Try a clearer photo of the label.");
  }

  const macros = {
    proteinG: Math.max(0, n(parsed?.macros?.proteinG, 0)),
    carbsG:   Math.max(0, n(parsed?.macros?.carbsG, 0)),
    fatsG:    Math.max(0, n(parsed?.macros?.fatsG, 0)),
  };
  const checked = reconcileCalories(parsed?.calories, macros);
  const confidence = normalizeFoodScanConfidence(parsed?.confidence);

  return {
    name: cleanText(parsed?.name, "Scanned food"),
    brand: cleanText(parsed?.brand),
    amount: Math.max(0.01, n(parsed?.amount, 1)),
    unit: normalizeFoodScanUnit(parsed?.unit),
    calories: checked.calories,
    macros,
    category: normalizeFoodScanCategory(parsed?.category),
    confidence: checked.adjusted ? lowerConfidence(confidence) : confidence,
    notes: cleanText(parsed?.notes),
  };
}

export async function scanMealFromImage({ base64, mimeType = "image/jpeg" } = {}) {
  if (!base64) throw new Error("No image provided for meal scan.");

  const prompt = `
You are an expert sports nutritionist analysing a meal photo for calorie and macro tracking.

Your job: identify EVERY distinct food item visible and estimate realistic portion sizes.

PORTION ESTIMATION CUES:
- Standard dinner plate = ~25cm diameter, lunch plate = ~20cm, small bowl = ~15cm
- Use any visible reference (phone, hand, utensil, cup) to calibrate scale
- Estimate depth and layering — rice hidden under protein still counts
- A protein fillet covering half a dinner plate = ~150-200g
- A palm-size serving of protein ≈ 85-100g
- A fist-size portion of starchy carbs (cooked) ≈ 150-200g
- Look for sheen or gloss on food indicating oil or sauce — always add it as a separate item

HIDDEN INGREDIENT RULES:
- Any pan-cooked or stir-fried item: add "Cooking oil" ~10-15g
- Salads with visible dressing: add as separate item
- Bread/burgers: count bun, patty, toppings separately
- Soups/stews: estimate liquid calories too

Return STRICT JSON, no markdown:
{
  "items": [
    {
      "name": "Grilled chicken breast",
      "grams": 180,
      "portionNote": "~180g fillet, ~60% of plate",
      "calories": 297,
      "macros": { "proteinG": 55, "carbsG": 0, "fatsG": 6 },
      "confidence": "high|medium|low"
    }
  ],
  "totalCalories": 0,
  "mealType": "breakfast|lunch|dinner|snack",
  "coachNote": "One specific, actionable observation about this meal.",
  "overallConfidence": "high|medium|low"
}

CRITICAL RULES:
- Separate EVERY visible ingredient — never bundle "chicken and rice" as one item
- Include sauces, oils, dressings, drinks, sides, condiments
- If food is partially hidden, include it with confidence "medium"
- calories and all macros must be numeric — never null or string
- totalCalories must equal the sum of all item calories
- Realistic restaurant/home plate: 400-1000 kcal typical range
- coachNote must be specific to THIS meal, not generic advice
`.trim();

  const text = await callGeminiParts(
    [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
    CONTEXT_PROMPTS.nutrition_scan,
    { responseMimeType: "application/json", temperature: 0.25, maxOutputTokens: 2400, timeoutMs: IMAGE_REQUEST_TIMEOUT_MS }
  );

  const parsed = extractJson(text) || {};

  const items = Array.isArray(parsed?.items)
    ? parsed.items.map((item) => {
        const macros = {
          proteinG: Math.max(0, n(item?.macros?.proteinG, 0)),
          carbsG: Math.max(0, n(item?.macros?.carbsG, 0)),
          fatsG: Math.max(0, n(item?.macros?.fatsG, 0)),
        };
        const checked = reconcileCalories(item?.calories, macros);
        const confidence = normalizeFoodScanConfidence(item?.confidence);
        return {
          name: cleanText(item?.name, "Food item"),
          grams: Math.max(1, n(item?.grams, 100)),
          portionNote: cleanText(item?.portionNote),
          calories: checked.calories,
          macros,
          confidence: checked.adjusted ? lowerConfidence(confidence) : confidence,
        };
      })
    : [];

  if (!items.length) {
    throw new Error("Couldn't identify any food in that photo. Try again with the whole plate in view.");
  }

  const totalCalories = items.reduce((s, i) => s + i.calories, 0);

  return {
    items,
    totalCalories,
    mealType: cleanText(parsed?.mealType, "meal"),
    coachNote: cleanText(parsed?.coachNote),
    overallConfidence: normalizeFoodScanConfidence(parsed?.overallConfidence),
  };
}

export async function getTaskSuggestions({
  date,
  context = "fitness and health focused lifestyle",
  existingTasks = [],
} = {}) {
  const taskList =
    Array.isArray(existingTasks) && existingTasks.length
      ? existingTasks.map((t) => `- ${t?.title || t?.text || ""}`).join("\n")
      : "None yet.";

  const prompt = `
Today is ${date || new Date().toISOString().slice(0, 10)}.
Context: ${context}.

Tasks already planned for today:
${taskList}

Suggest exactly 3 practical, actionable tasks that would complement these or fill gaps.
Focus on fitness, health, recovery, nutrition, and daily routine.
Return a JSON array only — no markdown, no preamble:
[
  { "icon": "💪", "title": "Short task title", "reason": "Why this matters today", "timeEstimate": "15 min" },
  { "icon": "🥗", "title": "...", "reason": "...", "timeEstimate": "..." },
  { "icon": "😴", "title": "...", "reason": "...", "timeEstimate": "..." }
]
  `.trim();

  try {
    const text = await callGemini(prompt, CONTEXT_PROMPTS.planner, {
      responseMimeType: "application/json",
      temperature: 0.4,
      maxOutputTokens: 1200,
    });

    const parsed = extractJson(text);
    if (!Array.isArray(parsed)) return [];

    return parsed.slice(0, 3).map((s) => ({
      icon: typeof s?.icon === "string" && s.icon.trim() ? s.icon.trim() : "📌",
      title: cleanText(s?.title, "Task"),
      reason: cleanText(s?.reason),
      timeEstimate: cleanText(s?.timeEstimate),
    }));
  } catch (e) {
    console.log("getTaskSuggestions error", e);
    return [];
  }
}

export async function getNotesSuggestions({ notesText = "" } = {}) {
  const prompt = `
The user has written the following personal notes:
"""
${String(notesText).slice(0, 1200)}
"""

Based on these notes, suggest exactly 4 practical, specific, actionable items.
For each item decide if it is best as a:
- task (something to do with no fixed time)
- reminder (time-sensitive notification, e.g. take medication, call someone)
- alarm (wake-up or timed event start)

Return a JSON array only — no markdown, no preamble:
[
  { "icon": "📋", "title": "Short action title (max 8 words)", "reason": "Why this matters based on the notes (1 sentence)", "type": "task", "suggestedTime": null },
  { "icon": "🔔", "title": "...", "reason": "...", "type": "reminder", "suggestedTime": "09:00" },
  { "icon": "⏰", "title": "...", "reason": "...", "type": "alarm", "suggestedTime": "07:00" },
  { "icon": "📋", "title": "...", "reason": "...", "type": "task", "suggestedTime": null }
]
`.trim();

  try {
    const text = await callGemini(prompt, CONTEXT_PROMPTS.planner, {
      responseMimeType: "application/json",
      temperature: 0.45,
      maxOutputTokens: 1000,
    });
    const parsed = extractJson(text);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 4).map((s) => ({
      icon: typeof s?.icon === "string" && s.icon.trim() ? s.icon.trim() : "📌",
      title: cleanText(s?.title, "Action"),
      reason: cleanText(s?.reason),
      type: ["task", "reminder", "alarm"].includes(s?.type) ? s.type : "task",
      suggestedTime: typeof s?.suggestedTime === "string" ? s.suggestedTime : null,
    }));
  } catch (e) {
    console.log("getNotesSuggestions error", e);
    return [];
  }
}

export async function scanShoppingList(imageDescriptionOrText = "") {
  const prompt = `
The user has provided the following shopping list text (may be from a photo or typed input):

"${imageDescriptionOrText}"

Extract all food/grocery items and return a JSON array only — no markdown, no preamble:
[
  { "name": "Chicken breast", "category": "protein", "quantity": "1kg" },
  { "name": "Broccoli", "category": "produce", "quantity": "" }
]

Rules:
- Output only valid JSON
- category must be one of: protein, produce, dairy, carbs, snacks, other
- If quantity is unknown, use empty string
- Include every distinct item you can identify
  `.trim();

  try {
    const text = await callGemini(prompt, CONTEXT_PROMPTS.shopping, {
      responseMimeType: "application/json",
      temperature: 0.3,
      maxOutputTokens: 1200,
    });

    const parsed = extractJson(text);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .map((item) => ({
        name: cleanText(item?.name, "Item"),
        category: normalizeShoppingCategory(item?.category),
        quantity: cleanText(item?.quantity),
      }))
      .filter((item) => item.name);
  } catch (e) {
    console.log("scanShoppingList error", e);
    return [];
  }
}

export async function getShoppingSuggestions({ prompt = "", existingItems = [], dietaryFilters = [] } = {}) {
  const existing = Array.isArray(existingItems) && existingItems.length
    ? existingItems.map((x) => `- ${cleanText(x)}`).join("\n")
    : "None";

  const filters = Array.isArray(dietaryFilters) && dietaryFilters.length
    ? `\nDietary requirements — strictly apply all of these: ${dietaryFilters.join(", ")}`
    : "";

  const textPrompt = `
Build a practical New Zealand grocery list as STRICT JSON only.

Return a JSON array with this shape:
[
  {
    "name": "Chicken breast",
    "category": "protein",
    "section": "Meat",
    "reason": "cheap lean protein"
  }
]

Rules:
- Only valid JSON
- Keep it practical and supermarket-friendly for NZ
- Use category only from: protein, produce, dairy, carbs, snacks, other
- section should be one short store section like Produce, Chilled, Pantry, Meat, Snacks, Frozen, Household
- Give 8 to 20 items
- Avoid duplicating items already on the current list when possible${filters}

Current list:
${existing}

User request:
${prompt}
  `.trim();

  const text = await callGemini(textPrompt, CONTEXT_PROMPTS.shopping, {
    responseMimeType: "application/json",
    temperature: 0.4,
    maxOutputTokens: 1600,
  });

  const parsed = extractJson(text);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((item) => ({
      name: cleanText(item?.name),
      category: normalizeShoppingCategory(item?.category),
      section: normalizeShoppingSection(item?.section),
      reason: cleanText(item?.reason),
    }))
    .filter((item) => item.name);
}

export async function getShoppingPriceComparison(items = [], options = {}) {
  const targetItems = Array.isArray(items) ? items.map((x) => cleanText(x)).filter(Boolean) : [];
  if (!targetItems.length) return [];

  const primaryStores = Array.isArray(options?.primaryStores) && options.primaryStores.length
    ? options.primaryStores
    : ["PAK'nSAVE", "Woolworths", "New World"];

  const secondaryStores = Array.isArray(options?.secondaryStores) ? options.secondaryStores : [];

  const prompt = `
Compare shopping prices in New Zealand for these items:
${targetItems.map((x) => `- ${x}`).join("\n")}

Stores that must be compared first:
${primaryStores.map((x) => `- ${x}`).join("\n")}

Optional alternate stores:
${secondaryStores.length ? secondaryStores.map((x) => `- ${x}`).join("\n") : "- None"}

Return STRICT JSON only as a flat array using this exact shape:
[
  {
    "item": "Chicken breast",
    "store": "PAK'nSAVE",
    "price": "$14.99/kg",
    "note": "estimated or typical shelf price if not live"
  }
]

Rules:
- Only valid JSON
- Provide 2 to 5 store rows per item where possible
- Always include the primary stores when you can
- Keep prices short
- If unsure, be honest in the note that the price is estimated
  `.trim();

  const text = await callGemini(prompt, CONTEXT_PROMPTS.shopping, {
    responseMimeType: "application/json",
    temperature: 0.25,
    maxOutputTokens: 2200,
  });

  const parsed = extractJson(text);
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((row) => ({
      item: cleanText(row?.item),
      store: cleanText(row?.store),
      price: cleanText(row?.price),
      note: cleanText(row?.note),
    }))
    .filter((row) => row.item && row.store);
}

export async function checkBodyScanPosition({ base64, mimeType = "image/jpeg", angle = "front" } = {}) {
  if (!base64) return { ready: false, feedback: "No image" };
  const facing = angle === "front" ? "facing toward" : angle === "side" ? "facing sideways to" : "facing away from";
  const prompt = `Analyse this camera frame. The person wants to take a body scan photo, ${facing} the camera.
Is a person clearly visible with their full body (head to feet) in frame and correctly oriented for a ${angle} shot?
Return ONLY valid JSON: {"ready": boolean, "feedback": "max 35 chars — short instruction or 'Hold still...'"}`;
  try {
    const text = await callGeminiParts(
      [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
      "You are a body scan positioning assistant. Respond only with the JSON object described.",
      { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 60, timeoutMs: 8000 }
    );
    const parsed = typeof text === "string" ? JSON.parse(text) : text;
    return { ready: !!parsed?.ready, feedback: String(parsed?.feedback || (parsed?.ready ? "Hold still..." : "Adjust position")) };
  } catch {
    return { ready: false, feedback: "Checking position..." };
  }
}

export async function identifyExerciseFromImage({ base64, mimeType = "image/jpeg", exerciseNames = [] } = {}) {
  if (!base64) return { exercise: null, confidence: "low", formNote: null };
  // Live Train photos go to the AI only after the lifter agreed on the consent screen
  if (!(await loadPhotosToAiAllowed())) return { exercise: null, confidence: "low", formNote: null };
  const list = exerciseNames.length ? `The session includes: ${exerciseNames.join(", ")}.` : "";
  const prompt = `What gym exercise is the person performing in this photo? ${list}
Return ONLY JSON: {"exercise": "exact name or null", "confidence": "high|medium|low", "formNote": "one short coaching tip or null"}`;
  try {
    const text = await callGeminiParts(
      [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
      "You are a gym exercise identification AI. Identify exercises accurately from photos.",
      { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 120, timeoutMs: 8000 }
    );
    // Tolerate fenced or slightly wrapped JSON — a parse error otherwise turns the feature off
    const p = (typeof text === "string" ? extractJson(text) : text) || {};
    return { exercise: p?.exercise || null, confidence: p?.confidence || "low", formNote: p?.formNote || null };
  } catch {
    return { exercise: null, confidence: "low", formNote: null };
  }
}

const LB_TO_KG = 0.45359237;

/**
 * Read the load being lifted from a camera frame (barbell plates, dumbbell /
 * kettlebell markings, machine stack pin). plannedWeightKg is only a tie-breaker.
 * Returns { weightKg | null, equipment, confidence, evidence, barKg, perSideKg,
 *           plates, matchesPlan, autoAccept }.
 * autoAccept is true only for a high-confidence read that agrees with the plan
 * (or a clear read with no plan); everything else should be confirmed by the user.
 */
export async function identifyLoadFromImage({
  base64,
  mimeType = "image/jpeg",
  exerciseName = "",
  plannedWeightKg = null,
} = {}) {
  const empty = { weightKg: null, equipment: "unknown", confidence: "low", evidence: "", barKg: null, perSideKg: null, plates: [], matchesPlan: false, autoAccept: false };
  if (!base64) return empty;
  if (!(await loadPhotosToAiAllowed())) return empty;

  const planned = n(plannedWeightKg, 0) > 0 ? n(plannedWeightKg, 0) : null;
  const prompt = `Identify the load being lifted in this gym camera frame.
Exercise: ${exerciseName || "unknown"}.
${planned ? `The plan says ${planned} kg. Use this ONLY to break a tie between readings that are otherwise equally likely — never report it unless the image supports it.` : "There is no planned weight."}

How to read it:
- Barbell: count the plates on ONE sleeve (inner to outer). Read printed numbers first; use colour only as a fallback (competition colours: red 25, blue 20, yellow 15, green 10, white 5; many gyms differ). Assume a 20 kg bar unless it is clearly a 15 kg bar, EZ bar, trap bar or fixed barbell. Include collars only if they are clearly competition collars (2.5 kg each).
- Dumbbells / kettlebells: read the printed number. For a pair, report the weight of ONE dumbbell.
- Weight stack machine / cable: read the number beside the pin if legible.
- If the plates are marked in lb, convert to kg.
- If you cannot see the load clearly, say so — do not guess.

Return ONLY JSON:
{
  "equipment": "barbell|dumbbell|kettlebell|machine|cable|bodyweight|unknown",
  "unit_seen": "kg|lb|unknown",
  "bar_kg": 20,
  "plates_per_side": [{"kg": 20, "count": 1}],
  "total_kg": 60,
  "confidence": "high|medium|low",
  "evidence": "short description of what you read, e.g. 'one blue 20 kg plate each side, numbers visible'"
}`;

  try {
    const text = await callGeminiParts(
      [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
      "You are a careful gym equipment reader. Report only what is visible. Respond only with the JSON described.",
      { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 300, timeoutMs: IMAGE_REQUEST_TIMEOUT_MS }
    );
    const p = extractJson(text);
    if (!p || typeof p !== "object") return empty;

    const equipment = ["barbell", "dumbbell", "kettlebell", "machine", "cable", "bodyweight"].includes(cleanText(p.equipment).toLowerCase())
      ? cleanText(p.equipment).toLowerCase()
      : "unknown";
    let confidence = normalizeFoodScanConfidence(p.confidence);
    const lbs = cleanText(p.unit_seen).toLowerCase() === "lb";
    const toKg = (v) => (lbs ? n(v, 0) * LB_TO_KG : n(v, 0));

    const plates = Array.isArray(p.plates_per_side)
      ? p.plates_per_side
          .map((pl) => ({ kg: Math.round(toKg(pl?.kg) * 100) / 100, count: Math.max(0, Math.round(n(pl?.count, 0))) }))
          .filter((pl) => pl.kg > 0 && pl.count > 0)
      : [];
    const barKg = equipment === "barbell" ? (toKg(p.bar_kg) > 0 ? Math.round(toKg(p.bar_kg) * 100) / 100 : 20) : null;
    const perSideKg = plates.length ? plates.reduce((s, pl) => s + pl.kg * pl.count, 0) : null;
    let weightKg = toKg(p.total_kg) > 0 ? toKg(p.total_kg) : null;

    // Barbell: trust our own plate maths over the model's total
    if (equipment === "barbell" && perSideKg != null) {
      const computed = barKg + perSideKg * 2;
      if (weightKg != null && Math.abs(computed - weightKg) > 0.5) confidence = lowerConfidence(confidence);
      weightKg = computed;
    }
    if (weightKg != null) weightKg = Math.round(weightKg * 4) / 4; // nearest 0.25 kg
    if (weightKg == null || equipment === "unknown" || equipment === "bodyweight") {
      return { ...empty, equipment, evidence: cleanText(p.evidence) };
    }

    const matchesPlan = planned != null && Math.abs(weightKg - planned) <= 1;
    return {
      weightKg,
      equipment,
      confidence,
      evidence: cleanText(p.evidence),
      barKg,
      perSideKg: perSideKg != null ? Math.round(perSideKg * 100) / 100 : null,
      plates,
      matchesPlan,
      autoAccept: confidence === "high" && (planned == null || matchesPlan),
    };
  } catch {
    return empty;
  }
}

export async function generatePlanUpdatesFromScan({ scan, planTitle = "", nutritionTargets = null } = {}) {
  if (!scan?.analysis) throw new Error("No scan analysis provided");
  const a = scan.analysis;
  const scores = a.scores || {};
  const prompt = `You are Kirox, a personal trainer reviewing a body scan to update a client's plan.

Scan results:
- Body fat: ${a.bodyFatEstimateRange || "unknown"}
- Scores (0-100): Leanness ${scores.leanness ?? "?"}, Muscle ${scores.muscularity ?? "?"}, Posture ${scores.posture ?? "?"}, Symmetry ${scores.symmetry ?? "?"}
- Summary: ${a.summary || ""}
- Focus areas: ${(a.focusAreas || []).join(", ") || "none"}
- Posture notes: ${(a.postureNotes || []).join(", ") || "none"}
- Muscle balance: ${(a.muscleBalanceNotes || []).join(", ") || "none"}
${planTitle ? `Current plan: ${planTitle}` : ""}
${nutritionTargets ? `Current nutrition: ${JSON.stringify(nutritionTargets)}` : ""}

Generate specific, actionable adjustments. Return ONLY JSON:
{
  "summary": "2-sentence assessment of where they are and direction to head",
  "priorityFocus": "the single most important thing to address right now",
  "workoutChanges": ["specific change with reason", "specific change with reason"],
  "nutritionChanges": ["specific change with reason"],
  "nextScanGoal": "what improvement to target by next scan"
}`;
  const text = await callGeminiParts(
    [{ text: prompt }],
    "You are Kirox. Generate specific, honest plan adjustments based on body scan data. Be direct.",
    { responseMimeType: "application/json", temperature: 0.4, maxOutputTokens: 700, timeoutMs: 20000 }
  );
  const p = typeof text === "string" ? JSON.parse(text) : text;
  return {
    summary: String(p?.summary || ""),
    priorityFocus: String(p?.priorityFocus || ""),
    workoutChanges: Array.isArray(p?.workoutChanges) ? p.workoutChanges : [],
    nutritionChanges: Array.isArray(p?.nutritionChanges) ? p.nutritionChanges : [],
    nextScanGoal: String(p?.nextScanGoal || ""),
  };
}

export async function recognizeGymMember({ frameBase64, mimeType = "image/jpeg", members = [] } = {}) {
  if (!frameBase64 || !members.length) return { recognized: false, memberId: null, name: null };
  if (!(await loadPhotosToAiAllowed())) return { recognized: false, memberId: null, name: null };
  const memberParts = members.flatMap(m => [
    { inlineData: { mimeType: "image/jpeg", data: m.faceBase64 } },
    { text: `Above photo: ${m.name} (id:${m.id})` },
  ]);
  const parts = [
    { text: "These are the registered gym members:" },
    ...memberParts,
    { text: "This is the current gym entrance camera frame:" },
    { inlineData: { mimeType, data: frameBase64 } },
    { text: `Is one of the registered members visible in this camera frame? Only return a match if you are reasonably confident. Return ONLY JSON: {"recognized": boolean, "memberId": "id or null", "name": "name or null", "confidence": "high|medium|low"}` },
  ];
  try {
    const text = await callGeminiParts(
      parts,
      "You are a gym entry recognition assistant. Compare the reference photos to the camera frame and identify the person. Respond only with the JSON object described.",
      { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 80, timeoutMs: 10000 }
    );
    const parsed = extractJson(text);
    if (!parsed?.recognized || parsed?.confidence === "low") return { recognized: false, memberId: null, name: null };
    // Only accept an id we actually sent — never trust a made-up member
    const member = members.find((m) => String(m.id) === String(parsed.memberId));
    if (!member) return { recognized: false, memberId: null, name: null };
    return { recognized: true, memberId: member.id, name: member.name, confidence: parsed.confidence };
  } catch {
    return { recognized: false, memberId: null, name: null };
  }
}

export async function classifyGymActivity({
  base64,
  mimeType = "image/jpeg",
  exerciseName = "",
  exerciseGroup = "",
  targetReps = "",
  currentSet = null,
  coachingFocus = "",
  recentIssues = [],
  faultCounts = {},
} = {}) {
  if (!base64) return { phase: "unknown" };
  if (!(await loadPhotosToAiAllowed())) return { phase: "unknown" };

  let policy;
  try {
    policy = buildLiveCoachPolicy({
      exerciseName,
      group: exerciseGroup,
      planFocus: coachingFocus,
      recentIssues,
      faultCounts,
    });
  } catch {
    policy = null;
  }

  const ruleLines = policy
    ? [
        `Lift: ${policy.label}`,
        `Target tempo: ${policy.tempoLabel}`,
        `Primary coaching focus: ${policy.liveCue || policy.primaryFocus}`,
        policy.formCues?.length ? `Key form cues: ${policy.formCues.slice(0, 3).join("; ")}` : "",
        policy.commonFaults?.length ? `Common faults: ${policy.commonFaults.slice(0, 3).join("; ")}` : "",
        policy.lastIssue ? `Recent issue: ${policy.lastIssue}` : "",
      ].filter(Boolean).join("\n")
    : `Planned coaching focus: ${coachingFocus || "none"}.`;

  const prompt = `Look at this gym/workout camera frame. Classify what the person is doing RIGHT NOW for an automatic set logger.
Exercise context: ${exerciseName || "unknown"}.
Target reps: ${targetReps || currentSet?.reps || "unknown"}.
${ruleLines}

Phase rules:
- "exercising" means the athlete is clearly inside a working set: visible rep movement, loaded exertion, or an active hold under tension for the planned exercise.
- "resting" means the athlete is between sets: standing still, sitting, walking, changing plates, adjusting equipment, drinking, talking, or setting up without visible reps.
- "absent" means no athlete is clearly visible in the training area.
- "unknown" means the frame is blocked, too blurry, too dark, or you cannot distinguish exercise from setup.

Be conservative. Do not mark "exercising" just because a person is near equipment, holding a weight, looking at a machine, or preparing to lift.
Set safetyFlag true only for an obvious risk such as collapsed posture under load, uncontrolled weight, failed rep, unsafe joint position, or a person trapped/pinned.

When phase is "exercising" and a clear form issue is visible, cue MUST be one short trainer command for THIS lift (tempo/form), not generic encouragement. Prefer the primary coaching focus or an escalated fix for a repeating fault. If nothing useful is visible, return cue as "".
If phase is "exercising", also set movementPhase for the current rep position (used by the live rep counter):
- setup: unracking / bracing / not yet moving a rep
- eccentric: lowering / hinging down / controlled negative
- bottom: deepest position (chest touch, hole, stretch)
- concentric: pressing / pulling / standing up
- top or lockout: full extension / standing tall / arms locked
- hold: isometric pause under load
- unknown: cannot tell
If you can roughly count completed reps so far in this set, set repEstimate; else null.

Reply with ONLY valid JSON, no other text:
{
  "phase":"exercising|resting|absent|unknown",
  "confidence":"high|medium|low",
  "movementPhase":"setup|eccentric|bottom|concentric|top|lockout|hold|unknown",
  "cue":"one short coaching cue if a clear useful cue is visible; prefer the planned coaching focus when relevant",
  "repEstimate": null,
  "safetyFlag": false
}
Confidence rules:
- high: the body/equipment position clearly supports the phase.
- medium: likely phase but partially obscured or only one cue is visible.
- low: weak evidence; prefer "unknown" over guessing.`;

  try {
    const text = await callGeminiParts(
      [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
      "You are a gym activity and rep-phase classifier. Respond only with the JSON object described.",
      // Full-size IP camera frames often take longer than 5 s to upload and classify
      { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 160, timeoutMs: 8000 }
    );
    const parsed = extractJson(text) || {};
    const phase = ["exercising", "resting", "absent", "unknown"].includes(parsed.phase)
      ? parsed.phase
      : "unknown";
    const confidence = ["high", "medium", "low"].includes(parsed.confidence) ? parsed.confidence : "medium";
    const movementRaw = String(parsed.movementPhase || "").trim().toLowerCase();
    const movementAllowed = new Set(["setup", "eccentric", "bottom", "concentric", "top", "lockout", "hold", "unknown", "down", "up"]);
    const movementPhase = movementAllowed.has(movementRaw) ? movementRaw : "unknown";
    // Number(null) is 0 — keep "unknown" as null so the rep counter isn't reset
    const repRaw = parsed.repEstimate;
    const repEstimate = repRaw !== null && repRaw !== undefined && repRaw !== "" && Number.isFinite(Number(repRaw))
      ? Math.max(0, Math.min(100, Math.round(Number(repRaw))))
      : null;
    return {
      phase,
      confidence,
      movementPhase,
      cue: String(parsed.cue || "").trim(),
      repEstimate,
      safetyFlag: yes(parsed.safetyFlag),
    };
  } catch {
    // failed: no answer at all (offline, signed out, limit reached), so callers can back off
    return { phase: "unknown", movementPhase: "unknown", failed: true };
  }
}

const UNCLEAR_FRAME_RE = /\b(can'?t|cannot|can not|unable to|couldn'?t) (see|tell|make out|judge)\b|\bno (one|person|athlete|body)\b|\bnot (clearly )?visible\b|\bout of (frame|view)\b|\btoo (dark|blurry)\b/i;

export async function analyzeFormFromImage({
  base64,
  mimeType = "image/jpeg",
  frames = null,
  measured = [],
  exerciseName = "Exercise",
  exerciseGroup = "",
  setData = {},
  coachingFocus = "",
  recentIssues = [],
  faultCounts = {},
  setContext: where = null,
} = {}) {
  // frames: [{ base64, mimeType, label }] taken during the set. A lone base64 is a photo the
  // lifter asked for by hand.
  const shots = Array.isArray(frames) && frames.length
    ? frames.filter((f) => f?.base64).slice(0, 4)
    : (base64 ? [{ base64, mimeType, label: "photo taken just now" }] : []);
  if (!shots.length) throw new Error("No image captured.");
  if (!(await loadPhotosToAiAllowed())) throw new Error("Photos to the AI are off.");
  const midSet = Array.isArray(frames) && frames.length > 0;

  const setContext = [
    setData?.weight ? `Weight: ${setData.weight}kg` : "",
    setData?.reps ? `Target reps: ${setData.reps}` : "",
    setData?.completedReps ? `Completed reps: ${setData.completedReps}` : "",
    setData?.duration ? `Duration: ${setData.duration}s` : "",
  ].filter(Boolean).join(", ");

  let ruleBlock = "";
  try {
    ruleBlock = formatExerciseRuleForAI(exerciseName, exerciseGroup, {
      planFocus: coachingFocus,
      recentIssues,
      faultCounts,
      plannedWeight: setData?.weight,
      plannedReps: setData?.reps,
    });
  } catch {
    ruleBlock = "";
  }

  const measuredLines = (Array.isArray(measured) ? measured : []).filter(Boolean);
  // Where this set sits in the exercise, and what the coach said last set
  const w = where || {};
  const placeLines = [
    w.setNo && w.setsTotal ? `This was set ${w.setNo} of ${w.setsTotal}${w.isLastSet ? ", the last set of this exercise today" : ""}.` : "",
    w.previousSetReps ? `Previous set: ${w.previousSetReps} reps${w.previousSetWeight ? ` at ${w.previousSetWeight}kg` : ""}.` : "",
    w.loadDecision ? `The app already told them about the weight: "${String(w.loadDecision).slice(0, 140)}"` : "",
    w.previousDebrief?.say ? `What you said after the previous set: "${String(w.previousDebrief.say).slice(0, 160)}"` : "",
    w.previousDebrief?.fault ? `The fault you called then: ${String(w.previousDebrief.fault).slice(0, 120)}` : "",
  ].filter(Boolean);
  const frameList = shots.map((f, i) => `Image ${i + 1}: ${f.label || "during the set"}`).join("\n");

  const prompt = `
You are Kirox, a strength coach standing beside the lifter. You can't see video, so you get:
${midSet ? "- frames the camera grabbed DURING the set, at the positions listed below" : "- one photo the lifter just asked you to look at"}
${measuredLines.length ? "- what on-device body tracking measured on every rep" : ""}

Exercise: ${exerciseName}
${setContext ? `Set: ${setContext}` : ""}
${placeLines.length ? placeLines.join("\n") : ""}
${frameList}
${measuredLines.length ? `\nMeasured on the set:\n${measuredLines.map((l) => `- ${l}`).join("\n")}` : ""}
${ruleBlock ? `\nWhat to look out for on this lift (a checklist, not a list of things to report):\n${ruleBlock}` : ""}

How to judge:
- First check the images show ${exerciseName}. If they show a different movement, set exerciseMatch false and leave fault, say and nextSetCue empty.
- If more than one person is visible, judge only the one doing the lift nearest the camera. If you can't tell who, athleteVisible false.
- A blurred or dark image is not evidence. A fault must show in at least two images, or in one image plus a measurement.
- Joint angles come from a single 2D camera and can be off by 10-15° when the lifter isn't side-on. Don't call depth or range on one angle alone.
- Only call a fault you can clearly see or that the measurements show. Name the rep it showed on.
- Never judge from someone standing between reps, setting up or racking. If no image shows a rep, say so.
- Most sets don't need a correction. If nothing clearly needs fixing, leave "fault" empty. Don't invent one.
- If you called a fault last set: say whether it got better or stayed. If it stayed, be firmer and use a different cue.
- Compare with the previous set when it helps ("one more than last set", "the same eight, cleaner").
- Don't talk about changing the weight; the app has made that call (quoted above if it said anything). Never contradict it.
- Keep any target inside the planned reps. On a 6-8 set, chase 8, not 10.
- On the last set of the exercise there is no next set: give one thing to take into next session instead.

How to talk ("say"):
- Like a good coach talking to the lifter between sets: plain spoken words, contractions, honest.
- 1 or 2 short sentences, under 22 words. One point that matters, then what to do next set.
- No cheerleading ("great job", "awesome", "keep it up"), no jargon ("RPE", "eccentric", "ROM"), no hedging.
- Push them to get better. A clean set with reps left: say so and give them something to chase (a rep more, a slower way down, a pause). A breakdown: say what to fix, not that they failed.
- Examples of the tone only: "Depth was there all set. Last two, your knees drifted in, so push them out." / "Clean, and one more than last set. Same again, and own the last rep." / "Better. Knees stayed out this time."

Return STRICT JSON only:
{
  "athleteVisible": true,
  "exerciseMatch": true,
  "seen": "One plain sentence on what you actually saw, naming the rep",
  "fault": "The one fault that matters most, with the rep it showed on, or empty",
  "positives": ["something specific done well, or empty"],
  "say": "What you'd say to them now",
  "nextSetCue": "2 to 5 words to remember next set, or empty",
  "score": 7,
  "safetyFlag": false,
  "estimatedWeight": null,
  "weightConfidence": "none|low|medium|high",
  "weightEvidence": "what showed the weight, or not visible"
}

Rules:
- athleteVisible: false when no image shows a person doing a rep clearly enough to judge (empty frame, too dark, blocked). Then fault, say and nextSetCue are "".
- score 1-10 for the form you could see (10 = textbook).
- safetyFlag: true only for a real injury risk you can see.
- estimatedWeight: kg, only when a dumbbell number, plate stack or machine pin is clearly readable; otherwise null.
  `.trim();

  const parts = [{ text: prompt }];
  shots.forEach((f, i) => {
    parts.push({ text: `Image ${i + 1}: ${f.label || "during the set"}` });
    parts.push({ inlineData: { mimeType: f.mimeType || "image/jpeg", data: f.base64 } });
  });

  const text = await callGeminiParts(
    parts,
    "You are Kirox, a strength coach watching a lifter's set. You talk like a real coach: short, honest, specific, and you push them to get better. You only call what you can see.",
    {
      responseMimeType: "application/json",
      temperature: 0.4,
      // Room for a model that thinks before answering; a cut-off reply reads as "unclear"
      maxOutputTokens: 1200,
      timeoutMs: 25000,
    }
  );

  const json = extractJson(text);
  const parsed = json || {};
  const seen = cleanText(parsed?.seen || parsed?.overall, "");
  const fault = cleanText(parsed?.fault);
  const corrections = fault
    ? [fault]
    : (Array.isArray(parsed?.corrections) ? parsed.corrections.map((x) => cleanText(x)).filter(Boolean).slice(0, 2) : []);
  const spoken = cleanText(parsed?.say);
  // Nobody doing a rep in view (setting up, walked off, camera blocked): not form feedback.
  // An empty, cut-off or blocked reply isn't a review either — don't present it as one.
  const unclear = !json
    || no(parsed?.athleteVisible)
    || no(parsed?.exerciseMatch)
    || (!corrections.length && !spoken && UNCLEAR_FRAME_RE.test(seen));

  return {
    unclear,
    fromFrames: midSet ? shots.length : 0,
    overall: seen || spoken || "Form checked.",
    spoken: unclear ? "" : spoken,
    score: Math.min(10, Math.max(1, Number(parsed?.score) || 7)),
    positives: Array.isArray(parsed?.positives)
      ? parsed.positives.map((x) => cleanText(x)).filter(Boolean).slice(0, 2)
      : [],
    corrections: unclear ? [] : corrections,
    nextSetCue: unclear ? "" : cleanText(parsed?.nextSetCue),
    tempoNote: "",
    safetyFlag: !unclear && yes(parsed?.safetyFlag),
    repCount: null,
    estimatedWeight: parsed?.estimatedWeight != null && String(parsed.estimatedWeight).trim() !== "" && Number(parsed.estimatedWeight) > 0
      ? Number(parsed.estimatedWeight)
      : null,
    weightConfidence: ["none", "low", "medium", "high"].includes(cleanText(parsed?.weightConfidence).toLowerCase())
      ? cleanText(parsed.weightConfidence).toLowerCase()
      : "none",
    weightEvidence: cleanText(parsed?.weightEvidence),
  };
}

export async function analyzeFormFromVideo({
  base64,
  mimeType = "video/mp4",
  exerciseName = "Exercise",
  exerciseGroup = "",
  setData = {},
  coachingFocus = "",
  recentIssues = [],
  faultCounts = {},
} = {}) {
  if (!base64) throw new Error("No video data provided.");
  if (!(await loadPhotosToAiAllowed())) throw new Error("Photos to the AI are off.");

  const setContext = [
    setData?.weight ? `Weight: ${setData.weight}kg` : "",
    setData?.reps ? `Target reps: ${setData.reps}` : "",
    setData?.completedReps ? `Completed reps: ${setData.completedReps}` : "",
  ].filter(Boolean).join(", ");

  let ruleBlock = "";
  let policy = null;
  try {
    policy = buildLiveCoachPolicy({
      exerciseName,
      group: exerciseGroup,
      planFocus: coachingFocus,
      recentIssues,
      faultCounts,
    });
    ruleBlock = formatExerciseRuleForAI(exerciseName, exerciseGroup, {
      planFocus: coachingFocus,
      recentIssues,
      faultCounts,
      plannedWeight: setData?.weight,
      plannedReps: setData?.reps,
    });
  } catch {
    ruleBlock = "";
    policy = null;
  }

  const prompt = `
You are Kirox, an expert strength and conditioning coach reviewing a gym set video.

Exercise: ${exerciseName}
${setContext ? `Set data: ${setContext}` : ""}
${ruleBlock ? `\n${ruleBlock}` : ""}

The clip may be up to 90 seconds long. Focus your analysis on the most representative 20-30 seconds of actual exercise movement — ignore any setup, rest, or off-camera time.

Coach THIS lift specifically. No generic encouragement. If the same issue is repeating (see last set issue / escalation), be firmer and more specific.
If the video is unclear, say what is uncertain — do not invent faults or loads.
Return STRICT JSON only.

Return exactly this shape:
{
  "overall": "One sentence overall assessment specific to this lift",
  "score": 7,
  "positives": ["string", "string"],
  "corrections": ["string", "string"],
  "nextSetCue": "One short focus cue for the next set",
  "tempoNote": "One sentence on pacing vs target ${policy?.tempoLabel || "controlled tempo"} if useful, else empty string",
  "safetyFlag": false
}

Rules:
- Only valid JSON, no markdown
- score is 1 to 10 (10 = perfect form)
- positives: 1 to 3 things done well (specific to this lift)
- corrections: 1 to 3 specific, actionable form fixes using this exercise's common faults (empty array if excellent or unclear)
- nextSetCue: short single coaching cue — prefer escalation if a fault is repeating
- tempoNote: compare to target tempo when useful; else ""
- safetyFlag: true only if there is a genuine injury risk observed
- Mention weight/reps only when present in set data or clearly visible
- If the video is unclear or too dark, say so in overall and score conservatively
  `.trim();

  const text = await callGeminiParts(
    [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
    "You are Kirox, an expert strength coach analysing gym exercise form from video. Be direct, lift-aware, and practical. No generic cheerleading.",
    {
      responseMimeType: "application/json",
      temperature: 0.3,
      maxOutputTokens: 1000,
      timeoutMs: VIDEO_REQUEST_TIMEOUT_MS,
    }
  );

  const parsed = extractJson(text) || {};

  return {
    overall: cleanText(parsed?.overall, "Form analysis complete."),
    score: Math.min(10, Math.max(1, Number(parsed?.score) || 7)),
    positives: Array.isArray(parsed?.positives)
      ? parsed.positives.map((x) => cleanText(x)).filter(Boolean).slice(0, 3)
      : [],
    corrections: Array.isArray(parsed?.corrections)
      ? parsed.corrections.map((x) => cleanText(x)).filter(Boolean).slice(0, 3)
      : [],
    nextSetCue: cleanText(parsed?.nextSetCue),
    tempoNote: cleanText(parsed?.tempoNote),
    safetyFlag: yes(parsed?.safetyFlag),
  };
}

export async function scanMachineDisplay({ base64, mimeType = "image/jpeg", activityId = "treadmill" } = {}) {
  if (!base64) throw new Error("No image data provided.");

  const prompt = `
You are reading the results display of a cardio machine (${activityId}).
Extract the workout stats shown on the display and return STRICT JSON only.

Return exactly this shape:
{
  "distanceKm": null,
  "distanceM": null,
  "durationMinutes": null,
  "calories": null,
  "floors": null,
  "incline": null,
  "level": null,
  "notes": ""
}

Rules:
- Only valid JSON, no markdown, no explanation
- Use null for any field not visible on the display
- distanceKm: distance in km (e.g. 4.5) — for treadmill/other
- distanceM: distance in metres (e.g. 2000) — for rower/skierg
- durationMinutes: total workout time in minutes as a number (e.g. 20.5)
- calories: calories burned as a number
- floors: number of floors climbed — for stair climber only
- incline: incline percentage as text (e.g. "1.0") — treadmill only
- level: resistance level as text — stair/bike/elliptical
- notes: any other notable stat shown, as a brief text string (or empty string)
  `.trim();

  const text = await callGeminiParts(
    [{ text: prompt }, { inlineData: { mimeType, data: base64 } }],
    "You are a precise OCR assistant reading fitness machine displays. Extract numbers accurately.",
    {
      responseMimeType: "application/json",
      temperature: 0.1,
      maxOutputTokens: 400,
      timeoutMs: IMAGE_REQUEST_TIMEOUT_MS,
    }
  );

  const parsed = extractJson(text) || {};
  return {
    distanceKm: parsed.distanceKm != null ? String(parsed.distanceKm) : "",
    distanceM: parsed.distanceM != null ? String(Math.round(parsed.distanceM)) : "",
    durationMinutes: parsed.durationMinutes != null ? Number(parsed.durationMinutes) : null,
    calories: parsed.calories != null ? String(Math.round(parsed.calories)) : "",
    floors: parsed.floors != null ? String(Math.round(parsed.floors)) : "",
    incline: cleanText(parsed.incline),
    level: cleanText(parsed.level),
    notes: cleanText(parsed.notes),
  };
}

export async function getShoppingAlternatives(itemName = "", dietaryFilters = []) {
  const name = cleanText(itemName);
  if (!name) return [];

  const filters = Array.isArray(dietaryFilters) && dietaryFilters.length
    ? dietaryFilters.join(", ")
    : "general";

  const prompt = `
Suggest 4 to 6 practical grocery alternatives for "${name}" available in New Zealand supermarkets.
Dietary requirements: ${filters}

Return STRICT JSON only — a flat array:
[
  {
    "name": "Firm tofu",
    "category": "protein",
    "section": "Chilled",
    "reason": "meat-free high-protein substitute"
  }
]

Rules:
- Only valid JSON, no markdown
- Each alternative must satisfy all dietary requirements listed
- Keep names short and supermarket-friendly
- category must be one of: protein, produce, dairy, carbs, snacks, other
- section must be one of: Produce, Chilled, Pantry, Meat, Snacks, Frozen, Household
  `.trim();

  try {
    const text = await callGemini(prompt, CONTEXT_PROMPTS.shopping, {
      responseMimeType: "application/json",
      temperature: 0.35,
      maxOutputTokens: 1000,
    });

    const parsed = extractJson(text);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .map((item) => ({
        name: cleanText(item?.name),
        category: normalizeShoppingCategory(item?.category),
        section: normalizeShoppingSection(item?.section),
        reason: cleanText(item?.reason),
      }))
      .filter((item) => item.name);
  } catch (e) {
    console.log("getShoppingAlternatives error", e);
    return [];
  }
}

const GOAL_REP_RANGES = {
  "Build muscle":    { low: 6,  high: 12 },
  "Muscle gain":     { low: 6,  high: 12 },
  "Build Muscle":    { low: 6,  high: 12 },
  "Strength":        { low: 1,  high: 5  },
  "Power":           { low: 3,  high: 6  },
  "Lose weight":     { low: 12, high: 20 },
  "Lose Fat":        { low: 12, high: 20 },
  "Fat loss":        { low: 12, high: 20 },
  "Endurance":       { low: 15, high: 25 },
  "General fitness": { low: 8,  high: 15 },
  "General Health":  { low: 8,  high: 15 },
  "Athletic":        { low: 6,  high: 12 },
};

function resolveCoachGoalKey(goal = "") {
  const raw = String(goal || "").trim();
  if (GOAL_REP_RANGES[raw]) return raw;
  const g = raw.toLowerCase();
  if (g.includes("strength") || g.includes("powerlift")) return "Strength";
  if (g.includes("power")) return "Power";
  if (g.includes("fat") || g.includes("lose") || g.includes("cut") || g.includes("weight loss")) {
    return "Fat loss";
  }
  if (g.includes("endur") || g.includes("cardio")) return "Endurance";
  if (g.includes("health") || g.includes("general")) return "General fitness";
  if (g.includes("athletic") || g.includes("sport")) return "Athletic";
  if (g.includes("muscle") || g.includes("hypertrophy") || g.includes("build") || g.includes("bulk")) {
    return "Build muscle";
  }
  return "Build muscle";
}

const GOAL_TEMPO = {
  "Build muscle":    "3s eccentric, 1s pause, 1s concentric — time under tension is the goal",
  "Muscle gain":     "3s eccentric, 1s pause, 1s concentric — time under tension is the goal",
  "Strength":        "controlled descent, then drive explosively through the sticking point",
  "Power":           "fast as possible — bar speed is the training stimulus",
  "Lose weight":     "controlled movement, keep density up, shorter rest",
  "Fat loss":        "controlled movement, keep density up, shorter rest",
  "Endurance":       "steady rhythm, nasal breathing where possible",
  "General fitness": "controlled movement throughout, no rushing",
};

const FORM_CUES_BY_GROUP = {
  chest:       "3-second eccentric. Bar touches chest, 1s pause, then drive. Retract scapula before unracking.",
  back:        "Retract scapula before pulling. Drive elbows — not hands. Squeeze lats at end range.",
  shoulders:   "3 seconds down, no momentum. Lead elbows on laterals. Lock out without shrugging.",
  legs:        "3-second descent. Break parallel. Drive through heels, brace hard.",
  quads:       "3-second descent. Break parallel. Drive through heels, keep torso upright.",
  hamstrings:  "Hinge at hips, not waist. Feel the stretch before reversing. Squeeze glutes at lockout.",
  glutes:      "Full hip extension at the top. Hard squeeze for 1s. Control the negative.",
  arms:        "Supinate fully at the top. Elbow stays pinned — no swinging. 3-second negative.",
  biceps:      "Supinate fully at the top. Elbow stays pinned — no swinging. 3-second negative.",
  triceps:     "Lock out fully. 3-second negative. Elbows tucked — no flare.",
  core:        "Exhale on contraction. Posterior tilt, no lumbar extension. Hold the peak 1s.",
  abs:         "Exhale on contraction. Posterior tilt, no lumbar extension. Hold the peak 1s.",
  cardio:      "Maintain consistent pace. Nose-breathe where possible. Cadence over speed.",
};

function getFormCue(exerciseGroup = "") {
  const g = exerciseGroup.toLowerCase();
  for (const key of Object.keys(FORM_CUES_BY_GROUP)) {
    if (g.includes(key)) return FORM_CUES_BY_GROUP[key];
  }
  return "Control the eccentric — 3 seconds down. Full range of motion. Breathe through the movement.";
}

const THEME_PERSONA = {
  kombat:  "You are a brutal Mortal Kombat warrior trainer. Short, intense, violent metaphors for progress. 'Finish the set.' 'No mercy on the negative.' 'Flawless execution.' 'Your opponent is the weight — destroy it.'",
  arni:    "You are old-school Pumping Iron Arnold. Obsessed with the pump, the burn, the muscle. 'Get to the pump!' 'Feel the burn in the muscle.' 'The mind is the limit.' Bodybuilding is life.",
  minions: "You are an enthusiastic, slightly chaotic coach. High energy, banana references welcome. Still technically accurate — just with unhinged enthusiasm.",
  matrix:  "You are a philosophical coach. The weight is a construct. 'There is no spoon.' 'Free your mind.' 'Break the simulation.' Intensity through mental focus, not aggression.",
  ocean:   "You are a calm, focused deep-sea coach. Measured, rhythmic. 'Breathe into the movement like water.' Flow state. Efficient and precise.",
  barbie:  "You are an empowering coach. Strong, capable, unstoppable. 'You can be anything — starting with stronger.' Direct and technically solid, but with confidence.",
  dark:    "You are a precise, no-nonsense personal trainer. Facts and directives only.",
  light:   "You are a supportive but technically demanding coach. Clear, direct, encouraging where earned.",
  vivid:   "You are a fired-up, intense coach. High energy. Get after it.",
};

// Optimal RPE zone per goal — used to diagnose under/overtraining
const GOAL_OPTIMAL_RPE = {
  "Build muscle":    { min: 7, max: 9 },
  "Muscle gain":     { min: 7, max: 9 },
  "Strength":        { min: 8, max: 10 },
  "Power":           { min: 8, max: 10 },
  "Lose weight":     { min: 6, max: 8 },
  "Fat loss":        { min: 6, max: 8 },
  "Endurance":       { min: 6, max: 8 },
  "General fitness": { min: 6, max: 8 },
};

function diagnoseSet({ goal, w, r, rpe, repRange, lastSessionSets, loadingPattern, avgWeightDelta }) {
  const optRPE = GOAL_OPTIMAL_RPE[goal] || { min: 7, max: 9 };
  const midRepTarget = Math.round((repRange.low + repRange.high) / 2);

  // — Rep quality
  let repStatus, repAction;
  if (r <= 0) {
    repStatus = "No reps logged";
    repAction = "Athlete must log reps — no data to coach from";
  } else if (r < repRange.low) {
    repStatus = `${r} reps — SHORT of the ${repRange.low}–${repRange.high} target. Weight is too heavy for ${goal}.`;
    repAction = `Drop weight next set until ${repRange.low}+ reps are achievable. Below target = wrong stimulus for ${goal}.`;
  } else if (r > repRange.high) {
    repStatus = `${r} reps — PAST the ${repRange.high} rep ceiling. This load is too light to drive ${goal}.`;
    repAction = `Load up immediately — ${r} reps is endurance territory, not ${goal}. Must increase weight next set.`;
  } else if (r === repRange.high) {
    repStatus = `${r} reps — hit the ceiling of the ${repRange.low}–${repRange.high} target.`;
    repAction = `Ceiling reached — increase weight next set, reset to ${repRange.low}–${repRange.low + 2} reps.`;
  } else {
    repStatus = `${r} reps — in the ${repRange.low}–${repRange.high} target zone, ${repRange.high - r} reps from ceiling.`;
    repAction = `Chase the ceiling — target ${repRange.high} reps next set at this weight, or add 2.5kg.`;
  }

  // — RPE quality
  let rpeStatus, rpeAction;
  if (rpe <= 0) {
    rpeStatus = "RPE not logged";
    rpeAction = "Log RPE after every set — it's the only way to know if you're working hard enough";
  } else {
    const repsInReserve = 10 - rpe;
    if (rpe < optRPE.min) {
      rpeStatus = `RPE ${rpe} — ${repsInReserve} reps left in reserve. WAY too easy for ${goal}.`;
      rpeAction = `Push to RPE ${optRPE.min}–${optRPE.max} — you're leaving the training stimulus on the table`;
    } else if (rpe > optRPE.max && rpe < 10) {
      rpeStatus = `RPE ${rpe} — very close to limit`;
      rpeAction = `Hold weight — recovery is now as important as load`;
    } else if (rpe >= 10) {
      rpeStatus = `RPE 10 — absolute maximum effort`;
      rpeAction = `Do not increase weight — consolidate at this load first`;
    } else {
      rpeStatus = `RPE ${rpe} — in the optimal ${optRPE.min}–${optRPE.max} zone for ${goal}`;
      rpeAction = rpe === optRPE.max ? `At the ceiling — next session consider adding weight` : `Good effort — maintain or push slightly`;
    }
  }

  // — Cross-session progression
  let progressionStatus = "";
  if (lastSessionSets.length > 0) {
    const lastWeights = lastSessionSets.map(s => parseFloat(s.weight) || 0).filter(v => v > 0);
    const lastTopWeight = lastWeights.length ? Math.max(...lastWeights) : 0;
    if (lastTopWeight > 0) {
      const delta = w - lastTopWeight;
      if (delta > 0) progressionStatus = `Up ${delta}kg from last session (was ${lastTopWeight}kg) — progressive overload is working`;
      else if (delta < 0) progressionStatus = `Down ${Math.abs(delta)}kg from last session (was ${lastTopWeight}kg) — regression, investigate why`;
      else progressionStatus = `Same weight as last session (${lastTopWeight}kg) — needs an increase soon or reps should go up`;
    }
  }

  // — Compute the prescribed next set
  let prescribedWeight = w;
  let prescribedReps = midRepTarget;

  if (r > 0 && w > 0) {
    // Follow session loading pattern first
    if (loadingPattern.includes("pyramid up") && avgWeightDelta > 0) {
      prescribedWeight = Math.round((w + avgWeightDelta) / 2.5) * 2.5;
    }
    // Override based on rep/RPE analysis
    if (rpe > 0 && rpe < optRPE.min && r >= repRange.low) {
      // Too easy — force a weight jump
      prescribedWeight = Math.round((w + 2.5) / 2.5) * 2.5;
    } else if (rpe >= 10 || (rpe > 0 && rpe > optRPE.max)) {
      // At limit — hold weight, target lower end of rep range
      prescribedWeight = w;
      prescribedReps = repRange.low;
    } else if (r > repRange.high) {
      // Reps too high — bump weight
      prescribedWeight = Math.round((w + 5) / 2.5) * 2.5;
    } else if (r < repRange.low) {
      // Reps too low — drop weight
      prescribedWeight = Math.max(2.5, Math.round((w - 2.5) / 2.5) * 2.5);
      prescribedReps = repRange.low;
    }
  }

  return { repStatus, repAction, rpeStatus, rpeAction, progressionStatus, prescribedWeight, prescribedReps };
}

export async function getSetCoaching({
  goal = "Build muscle",
  exerciseName = "",
  exerciseGroup = "",
  exercisePurpose = "",
  exerciseInstructions = "",
  exerciseProgression = "",
  exerciseCoachingFocus = "",
  allSets = [],
  planSets = [],
  currentSetIndex = 0,
  lastSessionSets = [],
  sessionHistory = [],
  nextExerciseName = null,
  themeId = "dark",
  reviewSummary = "", // from recent weekly review for recovery/nutrition context
  recentIssues = [],
  faultCounts = {},
} = {}) {
  const goalKey = resolveCoachGoalKey(goal);
  const repRange = GOAL_REP_RANGES[goalKey] || GOAL_REP_RANGES["Build muscle"];
  const goalTempo = GOAL_TEMPO[goalKey] || GOAL_TEMPO["Build muscle"];
  const formCueRef = getFormCue(exerciseGroup);
  let exercisePolicy = null;
  let exerciseRuleBlock = "";
  try {
    exercisePolicy = buildLiveCoachPolicy({
      exerciseName,
      group: exerciseGroup,
      planFocus: exerciseCoachingFocus,
      recentIssues,
      faultCounts,
    });
    exerciseRuleBlock = formatExerciseRuleForAI(exerciseName, exerciseGroup, {
      planFocus: exerciseCoachingFocus,
      recentIssues,
      faultCounts,
    });
  } catch {
    exercisePolicy = null;
    exerciseRuleBlock = "";
  }
  const formFocus = exerciseCoachingFocus
    || exercisePolicy?.liveCue
    || exercisePolicy?.primaryFocus
    || formCueRef;
  const tempoFocus = exercisePolicy?.tempoLabel || goalTempo;
  const setNum = currentSetIndex + 1;
  const totalSets = allSets.length;
  const hasMoreSets = setNum < totalSets;

  const doneSets = allSets.filter((s) => s.done);
  const currentSet = allSets[currentSetIndex] || {};
  // Prefer completed fields; parse rep ranges like "8-12" to the completed or low end
  const w = parseFloat(String(currentSet.completedWeight ?? currentSet.weight ?? "").replace(/[^\d.]/g, "")) || 0;
  const repsRaw = String(currentSet.completedReps ?? currentSet.reps ?? "");
  const r = parseInt(repsRaw.includes("-") ? repsRaw.split("-")[0] : repsRaw, 10) || 0;
  const rpe = Number(currentSet.rpe) || 0;

  const doneWeights = doneSets.map((s) => parseFloat(s.weight) || 0).filter((v) => v > 0);

  let loadingPattern = "straight sets";
  let avgWeightDelta = 0;
  if (doneWeights.length >= 2) {
    const deltas = doneWeights.slice(1).map((v, i) => v - doneWeights[i]);
    avgWeightDelta = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    if (avgWeightDelta > 1)  loadingPattern = `pyramid up (+${avgWeightDelta.toFixed(1)}kg avg per set)`;
    else if (avgWeightDelta < -1) loadingPattern = `pyramid down (${avgWeightDelta.toFixed(1)}kg avg per set)`;
  }

  // Run the diagnosis in JS — AI just provides the voice, not the analysis
  const diag = diagnoseSet({ goal: goalKey, w, r, rpe, repRange, lastSessionSets, loadingPattern, avgWeightDelta });

  // Workout modification suggestions — computed from objective data, not AI inference
  const optRPEForMod = GOAL_OPTIMAL_RPE[goalKey] || GOAL_OPTIMAL_RPE["Build muscle"] || { min: 7, max: 9 };

  const offlineCoachingResult = () => {
    const missingLoad = !(w > 0);
    const missingReps = !(r > 0);
    let feedback;
    if (missingLoad || missingReps) {
      feedback = [
        missingLoad ? "Load is unknown for this set." : `${w}kg logged.`,
        missingReps ? "Reps are unknown." : `${r} reps logged.`,
        "Confirm the missing number, then we will prescribe the next set.",
      ]
        .filter(Boolean)
        .join(" ");
    } else {
      feedback = `${w}kg × ${r} reps. ${diag.repAction || "Hold form and progress as planned."}`;
    }
    return {
      feedback,
      nextWeight: missingLoad ? null : hasMoreSets ? diag.prescribedWeight : null,
      nextReps: missingReps ? null : hasMoreSets ? diag.prescribedReps : null,
      note: formFocus || "Own the hardest part of the rep.",
      formCue: formFocus || "Control the eccentric. Full range.",
      supersetSuggestion: "",
      recoveryNote: rpe >= 9 ? "Take full rest and hydrate before the next set." : "",
      addSet: addSetSuggestion,
      dropset: dropsetSuggestion,
      offline: true,
      dataGaps: { missingLoad, missingReps },
    };
  };
  const hasMoreInTank = rpe > 0 && rpe < optRPEForMod.min && r >= repRange.low;
  const weightTooLight = r > repRange.high;
  const nearFailure = rpe > 0 && rpe >= optRPEForMod.max;

  const addSetSuggestion = (hasMoreInTank || weightTooLight) ? {
    weight: diag.prescribedWeight,
    reps: diag.prescribedReps,
  } : null;

  const dropsetSuggestion = nearFailure ? {
    weight: Math.max(2.5, Math.round((w * 0.75) / 2.5) * 2.5),
    reps: Math.min(repRange.high + 4, 20),
  } : null;

  // Compute explicit session context so the AI doesn't re-interpret raw numbers
  let sessionContext = "";
  if (doneSets.length === 1) {
    sessionContext = `First set of the session.`;
  } else {
    const doneReps = doneSets.map(s => parseInt(s.reps) || 0);
    const allWeightsSame = doneWeights.length > 0 && doneWeights.every(dw => Math.abs(dw - doneWeights[0]) < 0.5);
    const repsSummary = doneReps.join("→");

    if (allWeightsSame) {
      const allAboveCeiling = doneReps.every(dr => dr > repRange.high);
      const trend = doneReps.every((dr, i) => i === 0 || dr >= doneReps[i - 1]) ? "climbing" :
                    doneReps.every((dr, i) => i === 0 || dr <= doneReps[i - 1]) ? "dropping" : "mixed";
      sessionContext = `${doneSets.length} sets at same weight (${doneWeights[0]}kg), reps ${trend}: ${repsSummary}.`;
      if (r > repRange.high) {
        sessionContext += ` Reps have now exceeded the ${repRange.high}-rep ceiling — weight is confirmed too light for ${goalKey}.`;
      } else if (trend === "climbing" && r >= repRange.high) {
        sessionContext += ` Hit the rep ceiling. Increase weight next set.`;
      }
    } else {
      sessionContext = `${doneSets.length} sets done — ${loadingPattern}. Weights: ${doneWeights.join("→")}kg, reps: ${doneReps.join("→")}.`;
    }
  }

  const persona = THEME_PERSONA[themeId] || THEME_PERSONA.dark;

  const prompt = `${persona}

SET JUST COMPLETED — ${exerciseName}${exerciseGroup ? ` (${exerciseGroup})` : ""}
Result: ${w > 0 ? w + "kg" : "?kg"} × ${r > 0 ? r : "?"} reps${rpe > 0 ? ` @ RPE ${rpe}` : ""}
Context: ${sessionContext}
Goal: ${goalKey} | Rep target: ${repRange.low}–${repRange.high} | Tempo: ${tempoFocus}
Plan purpose: ${exercisePurpose || "not provided"}
Plan instructions: ${exerciseInstructions || "not provided"}
Plan progression rule: ${exerciseProgression || "not provided"}
Planned live cue: ${formFocus}
Sets remaining after this: ${Math.max(0, totalSets - setNum)}
${exerciseRuleBlock ? `\n${exerciseRuleBlock}\n` : ""}
${diag.progressionStatus ? `Cross-session: ${diag.progressionStatus}` : ""}
${reviewSummary ? `Recent review: ${reviewSummary}` : ""}

DIAGNOSIS — EXPRESS THIS IN YOUR VOICE, DO NOT RE-ANALYZE:
REPS: ${diag.repStatus}
ACTION: ${diag.repAction}
EFFORT: ${diag.rpeStatus}
ACTION: ${diag.rpeAction}
PRESCRIBED NEXT SET: ${w > 0 || r > 0 ? `${diag.prescribedWeight}kg x ${diag.prescribedReps} reps` : "insufficient load/rep data — ask for confirmation if needed"}
FORM FOCUS: ${formFocus}
${exercisePolicy?.isEscalated ? `ESCALATION (repeat fault): ${exercisePolicy.escalated.map((e) => e.message).join(" | ")}` : ""}

${addSetSuggestion ? `CAPACITY: Athlete clearly has more in reserve — in your feedback, tell them to add a set at ${addSetSuggestion.weight}kg × ${addSetSuggestion.reps} reps.` : ""}${dropsetSuggestion ? `\nFATIGUE: Athlete is at/near failure — in your feedback, suggest a dropset at ${dropsetSuggestion.weight}kg × ${dropsetSuggestion.reps} reps to extend the stimulus.` : ""}

Coach like a real PT for THIS lift. No generic encouragement. Mention weight/reps/tempo only when data exists. If load or reps are missing/uncertain, say so and ask for a quick confirmation.

Return JSON only — no markdown. Derive your answer ONLY from the diagnosis and exercise rule above:
{"feedback":"","nextWeight":${hasMoreSets ? diag.prescribedWeight : "null"},"nextReps":${hasMoreSets ? diag.prescribedReps : "null"},"note":"","formCue":"","supersetSuggestion":null,"recoveryNote":""}

feedback: 1-2 trainer sentences. What this set means + exact next action. No cheerleading.
note: One sharp directive specific to this exercise and movement phase. No generic phrases.
formCue: Single most important technique point for next set (use escalation if repeat fault). Required, never empty.
nextWeight/nextReps: The prescribed values — only override if the diagnosis clearly demands it. Use null if weight/reps data was missing.
recoveryNote: Short recovery/nutrition note only if effort was high; else "".`;

  try {
    const text = await callGemini(prompt, CONTEXT_PROMPTS.active_workout, {
      responseMimeType: "application/json",
      temperature: 0.4,
      maxOutputTokens: 900,
      timeoutMs: 20000,
    });
    const parsed = extractJson(text) || {};
    if (!parsed.feedback) console.warn("getSetCoaching: empty feedback. Raw:", text?.slice(0, 200));
    const missingLoad = !(w > 0);
    const missingReps = !(r > 0);
    let feedback = cleanText(parsed?.feedback);
    let formCue = cleanText(parsed?.formCue) || formFocus || "Control the eccentric. Full range.";
    let note = cleanText(parsed?.note);
    // Deterministic fallbacks when model is thin or data is missing
    if (!feedback) {
      return offlineCoachingResult();
    }
    if (missingLoad && !/weight|load|kg/i.test(feedback)) {
      feedback = `${feedback} Confirm the weight before we lock next-set load.`.trim();
    }
    if (!note) {
      note = formFocus || "Own the hardest part of the rep.";
    }
    return {
      feedback,
      nextWeight: missingLoad
        ? null
        : (parsed?.nextWeight != null ? Number(parsed.nextWeight) || null : (hasMoreSets ? diag.prescribedWeight : null)),
      nextReps: missingReps
        ? null
        : (parsed?.nextReps != null ? Number(parsed.nextReps) || null : (hasMoreSets ? diag.prescribedReps : null)),
      note,
      formCue,
      supersetSuggestion: cleanText(parsed?.supersetSuggestion),
      recoveryNote: cleanText(parsed?.recoveryNote),
      addSet: addSetSuggestion,
      dropset: dropsetSuggestion,
      offline: false,
      dataGaps: {
        missingLoad,
        missingReps,
      },
    };
  } catch (e) {
    console.error("getSetCoaching error:", e?.message || e);
    // Never leave the live coach silent — deterministic diagnosis is still useful offline
    return offlineCoachingResult();
  }
}

export async function estimateMacrosFromText(description) {
  if (!String(description || "").trim()) return null;

  const prompt = `Estimate calories and macros for this food description: "${String(description).trim()}"

Return STRICT JSON only, no markdown:
{
  "items": [
    {
      "name": "Food name",
      "grams": 150,
      "calories": 250,
      "macros": { "proteinG": 30, "carbsG": 20, "fatsG": 5 }
    }
  ],
  "totalCalories": 250
}

Rules:
- Separate each distinct food item
- If no weight given, estimate a realistic standard portion
- calories and all macro values must be positive numbers
- totalCalories must equal the sum of all item calories
- Be accurate for common NZ/Australian foods`;

  try {
    const text = await callGemini(prompt, CONTEXT_PROMPTS.nutrition_scan, {
      responseMimeType: "application/json",
      temperature: 0.2,
      maxOutputTokens: 800,
    });
    const parsed = extractJson(text) || {};
    const items = Array.isArray(parsed?.items)
      ? parsed.items.map((item) => {
          const grams = Math.max(1, n(item?.grams, 100));
          const macros = {
            proteinG: Math.max(0, n(item?.macros?.proteinG, 0)),
            carbsG: Math.max(0, n(item?.macros?.carbsG, 0)),
            fatsG: Math.max(0, n(item?.macros?.fatsG, 0)),
          };
          const checked = reconcileCalories(item?.calories, macros);
          return {
            name: cleanText(item?.name, "Food item"),
            grams,
            amount: grams,
            unit: "g",
            calories: checked.calories,
            macros,
            confidence: checked.adjusted ? "low" : "medium",
          };
        })
      : [];
    return { items, totalCalories: items.reduce((s, i) => s + i.calories, 0) };
  } catch (e) {
    console.error("estimateMacrosFromText error:", e?.message || e);
    return null;
  }
}

export default {
  askCoach,
  identifyLoadFromImage,
  generateWorkout,
  getTaskSuggestions,
  scanShoppingList,
  suggestExercisesFromEquipmentPhoto,
  scanFoodFromImage,
  scanMealFromImage,
  estimateMacrosFromText,
  getShoppingSuggestions,
  getShoppingPriceComparison,
  getShoppingAlternatives,
  analyzeFormFromVideo,
  analyzeFormFromImage,
  classifyGymActivity,
  scanMachineDisplay,
  getSetCoaching,
};

// ─── Bring in from Claude / Grok ─────────────────────────────────────────────
// A pasted conversation with no Kirox block in it → Gemini turns it into actions
export async function convertTextToKiroxActions(text = "") {
  const body = String(text || "").trim();
  if (!body) return [];
  const { IMPORT_FORMAT_GUIDE, extractActions } = await import("../lib/aiImport");
  const today = new Date();
  const todayKeyLocal = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const system = `You convert a conversation the user had with another AI coach into actions for the Kirox app. Today is ${todayKeyLocal}. Only include things the conversation actually settled on (a plan, targets, goals, tasks). Never invent numbers. Reply with ONLY a JSON array of actions, no prose.\n\n${IMPORT_FORMAT_GUIDE}`;
  const reply = await callGemini(`Conversation to convert:\n\n${body.slice(0, 24000)}`, system, { timeoutMs: 60000 });
  const parsed = extractJson(reply);
  return extractActions(Array.isArray(parsed) ? JSON.stringify(parsed) : JSON.stringify(parsed?.actions || []));
}
