function cleanText(value = "") {
  return String(value ?? "").trim().toLowerCase();
}

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  twentyfive: 25,
  thirty: 30,
  thirtyfive: 35,
  forty: 40,
  fortyfive: 45,
  fifty: 50,
};

function normaliseNumberWords(text) {
  return cleanText(text).replace(/\b(twenty five|thirty five|forty five)\b/g, (match) => match.replace(/\s+/g, ""));
}

function extractNumber(text) {
  const cleaned = normaliseNumberWords(text);
  const numeric = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (numeric) return Number(numeric[1]);
  const word = cleaned.split(/\s+/).find((part) => NUMBER_WORDS[part] != null);
  return word ? NUMBER_WORDS[word] : null;
}

/**
 * When coach is waiting for a missing load, accept bare numbers as weight.
 * "60", "60kg", "it was 60", "eighty"
 */
export function parseWeightReply(raw = "") {
  const text = cleanText(raw);
  if (!text) return null;
  // Ignore pure rep phrases while waiting for weight
  if (/\breps?\b/.test(text) && !/\b(kg|kilo|pound|lb)\b/.test(text)) return null;
  if (/\b(skip|unknown|not sure|no idea|cancel)\b/.test(text)) {
    return { type: "skip_weight", transcript: raw };
  }
  const weight = extractNumber(text);
  if (weight && weight > 0 && weight < 1000) {
    // Guard: very small bare numbers without unit while not clearly load-related
    // are still accepted when awaiting weight (user was just asked for kg).
    return {
      type: "save_weight",
      weight,
      unit: /\b(pounds?|lbs?)\b/.test(text) ? "lb" : "kg",
      transcript: raw,
      fromWeightPrompt: true,
    };
  }
  return null;
}

export function parseTrainerVoiceCommand(raw = "", options = {}) {
  const text = cleanText(raw);
  if (!text) return null;

  // If we just asked for the load, prefer weight parsing (including bare "60")
  if (options.awaitingWeight) {
    const weightReply = parseWeightReply(raw);
    if (weightReply) return weightReply;
  }

  const hasWake = /\b(kirox|kairos|kairox|kai rocks|coach)\b/.test(text);
  const saidBeginPhrase = /\b(kirox|kairos|kairox|kai rocks)\b\s*(begin|start|go|commence)\b/.test(text);
  const commandText = hasWake
    ? text.replace(/\b(kirox|kairos|kairox|kai rocks|coach)\b/g, "").trim()
    : text;

  if (!commandText) return null;

  // Order matters: multi-word intents first so e.g. "workout done" is not
  // swallowed by "done", and "start rest" is not swallowed by "start".
  if (/\b(finish workout|save workout|end workout|workout done)\b/.test(commandText)) {
    return { type: "finish_workout", transcript: raw };
  }

  if (/\b(done|finished|completed?|mark set|end set|start rest|rest now)\b/.test(commandText)) {
    return { type: "mark_set_done", transcript: raw };
  }

  if (/\b(resume|continue|reset done|ready now)\b/.test(commandText)) {
    return { type: "resume", transcript: raw };
  }

  if (/\b(add rep|plus rep|one more rep)\b/.test(commandText) || /\+ ?1\b/.test(commandText)) {
    const count = extractNumber(commandText) || 1;
    return { type: "add_rep", count: Math.max(1, Math.min(20, count)), transcript: raw };
  }

  if (/\b(remove rep|minus rep|take rep|subtract rep)\b/.test(commandText)) {
    const count = extractNumber(commandText) || 1;
    return { type: "remove_rep", count: Math.max(1, Math.min(20, count)), transcript: raw };
  }

  // Explicit rep count: "I did 8", "that was 10 reps", "reps 12", "8 reps"
  if (
    /\b(reps?|rep count|did|got|hit)\b/.test(commandText)
    && extractNumber(commandText) != null
    && !/\b(kg|kilo|kilograms?|pounds?|lbs?)\b/.test(commandText)
  ) {
    const reps = extractNumber(commandText);
    if (reps != null && reps > 0 && reps <= 100) {
      return { type: "set_reps", reps: Math.round(reps), transcript: raw };
    }
  }
  // Bare "8 reps" / "ten reps"
  if (/\breps?\b/.test(commandText)) {
    const reps = extractNumber(commandText);
    if (reps != null && reps > 0 && reps <= 100) {
      return { type: "set_reps", reps: Math.round(reps), transcript: raw };
    }
  }

  if (/\b(weight|load|that was|i used|record|logged|log)\b/.test(commandText) && /\b(kg|kilo|kilograms?|pounds?|lbs?|load|weight|that was|i used)\b/.test(commandText)) {
    const weight = extractNumber(commandText);
    if (weight && weight > 0) {
      return {
        type: "save_weight",
        weight,
        unit: /\b(pounds?|lbs?)\b/.test(commandText) ? "lb" : "kg",
        transcript: raw,
      };
    }
  }

  // Standalone load like "60 kilos" / "135 pounds"
  if (/\b(kg|kilos?|kilograms?|pounds?|lbs?)\b/.test(commandText)) {
    const weight = extractNumber(commandText);
    if (weight && weight > 0 && weight < 1000) {
      return {
        type: "save_weight",
        weight,
        unit: /\b(pounds?|lbs?)\b/.test(commandText) ? "lb" : "kg",
        transcript: raw,
      };
    }
  }

  // Form clear / good
  if (/\b(form (is |looks? |looked )?(good|fine|clean|ok|okay)|clear form|form ok|looks good)\b/.test(commandText)) {
    return { type: "form_ok", transcript: raw };
  }

  if (/\b(start|begin|commence|go)\b/.test(commandText) && !/\brest\b/.test(commandText)) {
    return { type: "start_set", transcript: raw, hasWake, saidBeginPhrase };
  }

  if (/\b(cue|tip|technique|form)\b/.test(commandText)) {
    return { type: "technique_cue", transcript: raw };
  }

  if (/\b(pause|stop)\b/.test(commandText)) {
    return { type: "pause", transcript: raw };
  }

  // Who is training / re-identify
  if (/\b(who am i|recognise me|recognize me|who is this|detect me)\b/.test(commandText)) {
    return { type: "identify", transcript: raw };
  }

  return null;
}
