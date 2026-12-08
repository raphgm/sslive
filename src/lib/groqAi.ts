// SSLive's AI calls go through the SKILL.SCH aiChat Cloud Function (same Firebase project). The Groq key lives
// only in Secret Manager on the server, so it never reaches the browser; aiChat also picks a working model when
// one hits its daily limit. Teachers must be signed in, which they are to create quizzes.
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth } from "../firebase";

// Models aiChat allows (functions/src/index.ts in webupgrade). Groq retired the old Llama 3 models.
const FAST_MODEL = "openai/gpt-oss-20b";
const SMART_MODEL = "openai/gpt-oss-120b";

// Kept for the existing callers: the AI is available whenever someone is signed in.
export const isGroqConfigured = (): boolean => true;

interface GroqOpts {
  model?: string;
  systemPrompt?: string;
  jsonMode?: boolean;
  retries?: number;
  temperature?: number;
}

type AiChatIn = { messages: { role: string; content: string }[]; model?: string; temperature?: number; maxTokens?: number; jsonMode?: boolean };
let call: ((d: AiChatIn) => Promise<{ data: { content: string } }>) | null = null;

async function groqChat(userPrompt: string, opts: GroqOpts = {}): Promise<string> {
  if (!auth.currentUser) throw new Error("Sign in to use the AI quiz builder.");
  call ||= httpsCallable<AiChatIn, { content: string }>(getFunctions(getApp(), "us-central1"), "aiChat", { timeout: 70000 }) as any;
  const payload: AiChatIn = {
    model: opts.model || FAST_MODEL,
    messages: [
      ...(opts.systemPrompt ? [{ role: "system", content: opts.systemPrompt }] : []),
      { role: "user", content: userPrompt },
    ],
    temperature: opts.temperature ?? 0.7,
    maxTokens: 4096,
    jsonMode: !!opts.jsonMode,
  };
  let lastErr: unknown = null;
  const maxAttempts = (opts.retries ?? 1) + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await call!(payload);
      const content = res?.data?.content;
      if (typeof content === "string" && content.length > 0) return content;
      throw new Error("The AI returned an empty answer.");
    } catch (e: any) {
      lastErr = e;
      // Not signed in or over the limit: retrying will not help.
      if (/unauthenticated|resource-exhausted|invalid-argument/.test(String(e?.code || ""))) break;
      if (attempt < maxAttempts) await new Promise(r => setTimeout(r, 600 * attempt));
    }
  }
  const msg = (lastErr as any)?.message;
  throw new Error(msg || "The AI could not answer right now. Please try again.");
}

// ─── Quiz generation ────────────────────────────────────────────────────────
export interface GeneratedQuestion {
  text: string;
  type: "multiple-choice" | "true-false" | "short-answer";
  options: string[];
  correctAnswer: string;
  correctOptionIndex: number;
  explanation: string;
}

export interface GeneratedQuizPayload {
  title: string;
  questions: GeneratedQuestion[];
}

export async function generateQuizWithGroq(opts: {
  topic: string;
  gradeLevel?: string;
  questionCount?: number;
  quizStyle?: string;
  enabledTypes?: { multipleChoice?: boolean; trueFalse?: boolean; shortAnswer?: boolean };
  companionText?: string;
}): Promise<GeneratedQuizPayload> {
  const count = Math.max(1, Math.min(50, opts.questionCount || 5));
  const grade = opts.gradeLevel || "High School";

  const types: string[] = [];
  if (opts.enabledTypes?.multipleChoice !== false) types.push("multiple-choice");
  if (opts.enabledTypes?.trueFalse) types.push("true-false");
  if (opts.enabledTypes?.shortAnswer) types.push("short-answer");
  if (types.length === 0) types.push("multiple-choice");

  const companion = (opts.companionText || "").slice(0, 4000);

  const prompt = `Generate exactly ${count} highly educational classroom quiz questions on the topic: "${opts.topic.slice(0, 800)}".

Grade Level: ${grade}
Allowed question types: ${types.join(", ")}
${opts.quizStyle ? `Quiz style: ${opts.quizStyle}` : ""}
${companion ? `Companion source material (refer to this for accuracy):\n"""\n${companion}\n"""` : ""}

Return ONLY a JSON object — no commentary — matching this schema exactly:
{
  "title": "string — a short, inspiring title for the quiz",
  "questions": [
    {
      "text": "string — the question",
      "type": "multiple-choice" | "true-false" | "short-answer",
      "options": ["string", ...],
      "correctAnswer": "string — the option content or short keyword",
      "correctOptionIndex": number,
      "explanation": "string — 1–2 sentence Socratic explanation"
    }
  ]
}

Rules:
- multiple-choice MUST have EXACTLY 4 options; correctOptionIndex 0–3.
- true-false MUST have options ["True","False"]; correctOptionIndex 0 or 1.
- short-answer MUST have empty options and correctOptionIndex -1; put the keyword in correctAnswer.
- Mix difficulty across the questions.
- Be factually accurate. If the topic is speculative or future-dated, frame questions about underlying concepts, not predictions.`;

  const raw = await groqChat(prompt, {
    jsonMode: true,
    model: count > 10 || companion ? SMART_MODEL : FAST_MODEL,
    systemPrompt:
      "You are a master classroom teacher. Return ONLY valid JSON matching the user's schema. Never include explanations, markdown fences, or prose outside the JSON object.",
    retries: 2,
    temperature: 0.6,
  });

  // Strip any accidental markdown fences just in case
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error("AI returned an invalid response. Please try again.");
  }

  const title = String(parsed.title || "AI Generated Quiz");
  const rawQs: any[] = Array.isArray(parsed.questions) ? parsed.questions : [];

  const questions: GeneratedQuestion[] = rawQs
    .map(q => {
      const type: GeneratedQuestion["type"] =
        q.type === "true-false" ? "true-false" : q.type === "short-answer" ? "short-answer" : "multiple-choice";
      let options: string[] = Array.isArray(q.options) ? q.options.map((o: any) => String(o)) : [];
      let correctOptionIndex = typeof q.correctOptionIndex === "number" ? q.correctOptionIndex : -1;
      let correctAnswer = String(q.correctAnswer || "");

      if (type === "true-false") {
        options = ["True", "False"];
        if (correctOptionIndex !== 0 && correctOptionIndex !== 1) {
          correctOptionIndex = correctAnswer.toLowerCase().startsWith("t") ? 0 : 1;
        }
        correctAnswer = options[correctOptionIndex];
      } else if (type === "short-answer") {
        options = [];
        correctOptionIndex = -1;
      } else {
        // multiple-choice — coerce to 4 options
        while (options.length < 4) options.push(`Option ${options.length + 1}`);
        if (options.length > 4) options = options.slice(0, 4);
        if (correctOptionIndex < 0 || correctOptionIndex > 3) {
          const matchIdx = options.findIndex(o => o.trim().toLowerCase() === correctAnswer.trim().toLowerCase());
          correctOptionIndex = matchIdx >= 0 ? matchIdx : 0;
        }
        correctAnswer = options[correctOptionIndex];
      }

      return {
        text: String(q.text || "").trim(),
        type,
        options,
        correctAnswer,
        correctOptionIndex,
        explanation: String(q.explanation || "").trim(),
      };
    })
    .filter(q => q.text.length > 0);

  if (questions.length === 0) {
    throw new Error("AI didn't return any usable questions. Please try a more specific topic.");
  }

  return { title, questions };
}

// ─── Visual Summary ────────────────────────────────────────────────────────────

export interface VisualSummaryPoint {
  /** Short concept title (3–6 words) */
  concept: string;
  /** One-sentence real-world explanation */
  caption: string;
  /** Single keyword or short phrase for image search (e.g. "solar panels", "supply demand") */
  imageKeyword: string;
}

export interface VisualSummary {
  /** Lesson/quiz title */
  title: string;
  /** 5 key concept cards */
  points: VisualSummaryPoint[];
}

/**
 * Ask Groq to extract 5 key visual concepts from the lesson/quiz topic.
 * Each concept includes a real-world caption and an Unsplash-friendly image keyword.
 */
export async function generateVisualSummary(
  lessonTitle: string,
  questions: { text: string; correctAnswer: string; explanation?: string }[],
): Promise<VisualSummary> {
  const qContext = questions
    .slice(0, 10)
    .map((q, i) => `${i + 1}. Q: ${q.text} | A: ${q.correctAnswer}${q.explanation ? ` | Hint: ${q.explanation}` : ""}`)
    .join("\n");

  const prompt = `You are a visual learning designer. Given the lesson title and quiz Q&A below, extract exactly 5 key concepts from this lesson.

Lesson: "${lessonTitle}"

Quiz Q&A:
${qContext}

Return ONLY a JSON object with this exact schema:
{
  "title": "string — the lesson title",
  "points": [
    {
      "concept": "string — 3 to 6 word concept title",
      "caption": "string — one sentence explaining this concept with a real-world analogy or example",
      "imageKeyword": "string — 1 to 3 words for an Unsplash image search that perfectly illustrates this concept visually (e.g. 'solar panel roof', 'stock market chart', 'DNA helix')"
    }
  ]
}

Rules:
- Exactly 5 points.
- imageKeyword must be concrete and visual — not abstract (avoid words like 'concept', 'idea', 'learning').
- captions must be plain English, vivid, and relatable to a student.
- Do not add commentary outside the JSON.`;

  const raw = await groqChat(prompt, {
    model: FAST_MODEL,
    jsonMode: true,
    systemPrompt: "You are an expert educational visual designer. Return ONLY valid JSON.",
    retries: 2,
    temperature: 0.65,
  });

  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error("Visual summary AI returned invalid JSON.");
  }

  const points: VisualSummaryPoint[] = (Array.isArray(parsed.points) ? parsed.points : [])
    .slice(0, 5)
    .map((p: any) => ({
      concept: String(p.concept || "Key Concept").trim(),
      caption: String(p.caption || "").trim(),
      imageKeyword: String(p.imageKeyword || lessonTitle).trim(),
    }))
    .filter((p: VisualSummaryPoint) => p.concept && p.caption);

  if (points.length === 0) throw new Error("No visual summary points returned.");

  return { title: String(parsed.title || lessonTitle), points };
}
