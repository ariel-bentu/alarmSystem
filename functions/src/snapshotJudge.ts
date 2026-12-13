import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { JudgeKeys } from "./judgeConfig";

export type Verdict = "safe" | "breach";

export interface JudgeContext {
  sensorName: string;
  channel: number;
  // The channel's human name from project.cameraNames, when it has one.
  // Better scene context for a vision model than a bare number — "Front door"
  // says what the frame should contain. Absent for an unnamed channel, which
  // falls back to "camera N".
  cameraName?: string;
  armed: boolean;
  timeOfDay: string;
  prompt: string;
}

export interface SnapshotJudge {
  judge(jpeg: Buffer, ctx: JudgeContext): Promise<{ verdict: Verdict; reason: string }>;
}

export class NullJudge implements SnapshotJudge {
  async judge(_jpeg: Buffer, _ctx: JudgeContext): Promise<{ verdict: Verdict; reason: string }> {
    return { verdict: "breach", reason: "judge disabled" };
  }
}

const DEFAULT_CLAUDE_MODEL = "claude-haiku-4-5";

// Pinned, NOT the "gemini-flash-lite-latest" alias: that alias currently
// resolves to a 2.5-era model and can be repointed by Google at any time. An
// alarm system should not change its judging behaviour on someone else's
// release schedule.
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const VerdictSchema = z.object({
  verdict: z.enum(["safe", "breach"]),
  reason: z.string(),
});

/**
 * The judging prompt, shared by every provider so their wording cannot drift
 * apart — a verdict must mean the same thing whichever model produced it.
 */
export function buildPrompt(ctx: JudgeContext): string {
  return (
    "You are a home security camera monitor. Look at this single still frame from " +
    `sensor "${ctx.sensorName}" (${
      ctx.cameraName ? `camera "${ctx.cameraName}"` : `camera ${ctx.channel}`
    }), captured during ${ctx.timeOfDay}, ` +
    `while the system is ${ctx.armed ? "armed" : "disarmed"}.\n\n` +
    `Scene notes from the homeowner (ignore these known quirks): ${ctx.prompt || "(none)"}\n\n` +
    "Decide whether a person or intruder is visible in the frame. Respond with verdict " +
    '"breach" if and only if a person or intruder is visible. If the frame is empty, ' +
    'ambiguous, or shows only the known quirks above, respond "safe". Give a brief reason.'
  );
}

const FAIL_SAFE = { verdict: "breach" as const, reason: "judge error (fail-safe)" };

/**
 * Vision-model judge: sends the camera JPEG to Claude along with the
 * per-project scene-quirk prompt and asks whether a person/intruder is
 * visible. FAIL-SAFE: any error, malformed response, or non-"safe"/"breach"
 * verdict resolves to `breach` — a broken judge must never suppress an alarm.
 */
export class ClaudeJudge implements SnapshotJudge {
  private readonly client: Anthropic;
  private readonly model: string;

  constructor(apiKey: string, model?: string) {
    this.client = new Anthropic({ apiKey });
    this.model = model || DEFAULT_CLAUDE_MODEL;
  }

  async judge(jpeg: Buffer, ctx: JudgeContext): Promise<{ verdict: Verdict; reason: string }> {
    try {
      const message = await this.client.messages.parse({
        model: this.model,
        max_tokens: 1024,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") },
              },
              { type: "text", text: buildPrompt(ctx) },
            ],
          },
        ],
        output_config: {
          format: zodOutputFormat(VerdictSchema),
        },
      });

      const parsed = message.parsed_output;
      if (!parsed || (parsed.verdict !== "safe" && parsed.verdict !== "breach")) {
        return FAIL_SAFE;
      }

      return { verdict: parsed.verdict, reason: parsed.reason };
    } catch {
      return FAIL_SAFE;
    }
  }
}

// Gemini's structured-output equivalent of VerdictSchema above.
const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    verdict: { type: "STRING", enum: ["safe", "breach"] },
    reason: { type: "STRING" },
  },
  required: ["verdict", "reason"],
};

/**
 * Vision-model judge backed by the Gemini REST API. Same contract and the same
 * FAIL-SAFE posture as ClaudeJudge: any error, non-200, malformed body, or
 * unrecognised verdict resolves to `breach`.
 *
 * Plain `fetch` rather than @google/genai — the request is one POST and the
 * SDK would be another dependency to cold-start.
 *
 * NOTE: no `thinkingConfig`. Setting `thinkingBudget: 0` makes flash-lite
 * reject the whole request with a bare HTTP 400 INVALID_ARGUMENT that names no
 * field; the lite models answer in ~1.3s without it anyway.
 */
export class GeminiJudge implements SnapshotJudge {
  private readonly apiKey: string;
  private readonly model: string;

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this.model = model || DEFAULT_GEMINI_MODEL;
  }

  async judge(jpeg: Buffer, ctx: JudgeContext): Promise<{ verdict: Verdict; reason: string }> {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-goog-api-key": this.apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    inline_data: {
                      mime_type: "image/jpeg",
                      data: jpeg.toString("base64"),
                    },
                  },
                  { text: buildPrompt(ctx) },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: "application/json",
              responseSchema: GEMINI_RESPONSE_SCHEMA,
            },
          }),
        }
      );

      if (!res.ok) {
        console.error(`GeminiJudge: HTTP ${res.status} from ${this.model}`);
        return FAIL_SAFE;
      }

      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = body.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) return FAIL_SAFE;

      const parsed = VerdictSchema.safeParse(JSON.parse(text));
      if (!parsed.success) return FAIL_SAFE;

      return { verdict: parsed.data.verdict, reason: parsed.data.reason };
    } catch {
      return FAIL_SAFE;
    }
  }
}

const DEFAULT_DECISION_MODEL = "gemini-decision-1";

/**
 * p(person) at or above this is a breach. Picked from this project's own
 * frames (2026-12-08). Empty scenes (night, lens blobs, insects) scored
 * 0.08-0.39, the 0.39 being a pedestrian on the street beyond the wall.
 * Daylight people scored 0.95, but people after dark (streetlit, 17:52) only
 * 0.54-0.87, the low end being just feet at the frame edge. Was 0.5; lowered
 * to 0.45 for headroom on that low end, since a miss costs more than a
 * needless siren. Deep-night IR positives still untested.
 */
export const DECISION_BREACH_THRESHOLD = 0.45;

/**
 * The Decisions API takes a typed question and returns a calibrated
 * probability instead of generated text. The model never sees the question
 * KEY, so the instructions carry the whole question. The criteria name the
 * known false-positive sources explicitly — lens artifacts are what this
 * project's false alarms actually were.
 */
const DECISION_QUESTION = {
  type: "noul",
  instructions:
    "Is a person (or any part of a human body) visible anywhere in this security " +
    "camera frame? The frame may contain two stacked views from the same camera.",
  criteria: {
    true_description: "A human or part of a human is visible",
    false_description:
      "No human is visible; only empty scenery, lights, insects, lens glare, " +
      "animals, vehicles or shadows",
  },
};

/**
 * EXPERIMENTAL, observe-only (camera person trigger). "A person OUTSIDE the
 * house" rather than "any person": camera 1's lower lens looks through the
 * living-room glass door, and in the first five observed nights (2026-12-08..12)
 * every "person" it reported was the family indoors. Tested 2026-12-13 on the
 * 55 frames then in Storage: indoor people fell from 0.49-0.90 to <= 0.21
 * while people outdoors stayed 0.45-0.97. A stricter wording that also
 * excluded "beyond the boundary wall" missed 3 of 4 night frames of someone
 * AT the gate, so the gate and walls are named as inside on purpose.
 */
export const OUTDOOR_QUESTION = {
  type: "noul",
  instructions:
    "Is a person (or any part of a human body) visible OUTSIDE the house in the current frame: " +
    "in the garden, yard, paths, patio, driveway, at the gate or on the walls? The frame may " +
    "contain two stacked views from the same camera. Ignore people who are INSIDE the house, " +
    "seen through a window or glass door, and people shown on a TV screen.",
  criteria: {
    true_description: "A human or part of a human is visible outside the house in the current frame",
    false_description:
      "No human outside the house in the current frame: only people inside the house seen " +
      "through windows or glass doors, a TV screen, empty scenery, lights, insects, lens " +
      "glare, animals, vehicles or shadows",
  },
};

/**
 * OUTDOOR_QUESTION with an empty reference frame of the same camera shown
 * first. Same test: the weakest real person (night, at the gate) rose from
 * 0.49 to 0.68 while empty and indoor-only frames stayed <= 0.24. Caveat: the
 * night reference there was minutes old, which flatters it.
 */
const OUTDOOR_REF_QUESTION = {
  ...OUTDOOR_QUESTION,
  instructions:
    "Two frames from the same fixed camera. The FIRST is a reference of the scene with nobody " +
    "in it, taken in similar light. The SECOND is the current frame. Judge only the CURRENT " +
    "frame; use the reference to tell what normally belongs in the scene. " +
    OUTDOOR_QUESTION.instructions,
};

/** Scores from DecisionJudge.observeScores(). */
export interface ObserveScores {
  /** p(any person visible) — the live judge's own question. */
  person: number;
  /** p(person outside the house), frame alone. */
  outdoor: number;
  /** p(person outside the house) given a reference frame; null without one. */
  outdoorRef: number | null;
}

/** Context the LLM judges get from buildPrompt(), as Decisions input text. */
export function buildDecisionContext(ctx: JudgeContext): string {
  return (
    `Home security camera frame from sensor "${ctx.sensorName}" (${
      ctx.cameraName ? `camera "${ctx.cameraName}"` : `camera ${ctx.channel}`
    }), captured during ${ctx.timeOfDay}, while the system is ` +
    `${ctx.armed ? "armed" : "disarmed"}. Scene notes from the homeowner ` +
    `(known quirks, not people): ${ctx.prompt || "(none)"}`
  );
}

/**
 * Judge backed by the Gemini Decisions API (`gemini-decision-1`). Uses the
 * same Gemini API key as GeminiJudge. Chosen over generateContent for speed
 * (~0.6s vs ~1.3s median, measured 2026-12-08 on this project's frames), cost
 * (~580 vs ~1,230 tokens, at a third of the price) and a tunable probability
 * instead of an opaque verdict. It gives no reasoning, so `reason` carries
 * the probability, which is more useful for tuning the threshold anyway.
 *
 * `resolution: "low"`: high resolution was both slower and worse here — it
 * scored a lens blob 0.88 "person".
 *
 * Same FAIL-SAFE contract as the other judges: any error, non-200, or missing
 * or non-numeric probability resolves to `breach`.
 */
export class DecisionJudge implements SnapshotJudge {
  private readonly apiKey: string;
  private readonly model: string;

  constructor(apiKey: string, model?: string) {
    this.apiKey = apiKey;
    this.model = model || DEFAULT_DECISION_MODEL;
  }

  async judge(jpeg: Buffer, ctx: JudgeContext): Promise<{ verdict: Verdict; reason: string }> {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/decisions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          model: this.model,
          input: [
            { type: "text", text: buildDecisionContext(ctx) },
            {
              type: "image",
              data: jpeg.toString("base64"),
              mime_type: "image/jpeg",
              resolution: "low",
            },
          ],
          questions: { person: DECISION_QUESTION },
        }),
      });

      if (!res.ok) {
        console.error(`DecisionJudge: HTTP ${res.status} from ${this.model}`);
        return FAIL_SAFE;
      }

      const body = (await res.json()) as { answers?: { person?: { noul?: unknown } } };
      const p = body.answers?.person?.noul;
      if (typeof p !== "number" || !Number.isFinite(p)) return FAIL_SAFE;

      const breach = p >= DECISION_BREACH_THRESHOLD;
      return {
        verdict: breach ? "breach" : "safe",
        reason: `${breach ? "person likely" : "no person"} (p=${p.toFixed(2)})`,
      };
    } catch {
      return FAIL_SAFE;
    }
  }

  /**
   * Observe-only scoring for the camera person trigger: the live question,
   * the outdoor-only question, and (given a reference) the outdoor question
   * with the reference shown first. Two concurrent calls, since the reference
   * changes the input. Null when the main call fails; outdoorRef is null when
   * there is no reference or only the reference call fails.
   */
  async observeScores(
    jpeg: Buffer,
    ctx: JudgeContext,
    reference?: Buffer | null
  ): Promise<ObserveScores | null> {
    const context = { type: "text", text: buildDecisionContext(ctx) };
    const image = (b: Buffer) => ({
      type: "image", data: b.toString("base64"), mime_type: "image/jpeg", resolution: "low",
    });
    const [main, withRef] = await Promise.all([
      this.ask([context, image(jpeg)], { person: DECISION_QUESTION, outdoor: OUTDOOR_QUESTION }),
      reference
        ? this.ask(
            [
              context,
              { type: "text", text: "Reference frame (empty scene):" },
              image(reference),
              { type: "text", text: "Current frame:" },
              image(jpeg),
            ],
            { outdoor: OUTDOOR_REF_QUESTION }
          )
        : Promise.resolve(null),
    ]);
    if (main?.person === undefined || main.outdoor === undefined) return null;
    return { person: main.person, outdoor: main.outdoor, outdoorRef: withRef?.outdoor ?? null };
  }

  /** One Decisions call; the numeric answer per question key, or null on any failure. */
  private async ask(
    input: unknown[],
    questions: Record<string, unknown>
  ): Promise<Record<string, number> | null> {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/decisions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({ model: this.model, input, questions }),
      });
      if (!res.ok) {
        console.error(`DecisionJudge: HTTP ${res.status} from ${this.model}`);
        return null;
      }
      const body = (await res.json()) as { answers?: Record<string, { noul?: unknown }> };
      const out: Record<string, number> = {};
      for (const key of Object.keys(questions)) {
        const p = body.answers?.[key]?.noul;
        if (typeof p !== "number" || !Number.isFinite(p)) return null;
        out[key] = p;
      }
      return out;
    } catch {
      return null;
    }
  }
}

/**
 * Picks the judge for a project's configured provider. Returns NullJudge for
 * an unknown/disabled provider OR when the selected provider has no key —
 * NullJudge answers "breach", so a misconfiguration is noisy, never silent.
 */
export function judgeFor(
  provider: string | undefined,
  keys: JudgeKeys,
  model: string | undefined,
): SnapshotJudge {
  if (provider === "claude" && keys.anthropic) {
    return new ClaudeJudge(keys.anthropic, model);
  }
  if (provider === "gemini" && keys.gemini) {
    return new GeminiJudge(keys.gemini, model);
  }
  if (provider === "gemini-decision" && keys.gemini) {
    return new DecisionJudge(keys.gemini, model);
  }
  return new NullJudge();
}
