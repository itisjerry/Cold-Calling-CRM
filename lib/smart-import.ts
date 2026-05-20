// AI-powered lead extractor. Accepts any blob of text (CSV chunk, raw paste,
// PDF-extracted text, etc.) and returns a list of normalized lead records.
// Server-only — needs ANTHROPIC_API_KEY.

const MODEL = "claude-sonnet-4-6"; // structured extraction quality > Haiku, cheap enough for occasional batches

const SYSTEM_PROMPT = `You are a CRM lead-data extractor.

Given raw lead data in any format (CSV rows, Excel-pasted tables, PDF dumps, freeform notes),
extract every distinct lead you can identify and output STRICT JSON:

{
  "leads": [
    {
      "name": string,                    // required — best-guess full name
      "company": string | null,
      "title": string | null,            // job title
      "email": string | null,
      "phone": string | null,            // include country code if known; raw is fine
      "city": string | null,
      "state": string | null,
      "country": string | null,          // 2-letter code if known, else full name, else null
      "industry": string | null,
      "service_interest": string | null, // what service / product they care about
      "source": string,                  // describe how this lead was acquired / channel / list
      "scenario": string,                // 1-3 sentence description of the lead's situation, intent, or notes
      "priority": "urgent" | "high" | "normal" | "low",  // infer from keywords like "ASAP", "deadline", "urgent", "interested but slow", etc.
      "temperature": "Hot" | "Warm" | "Cold",            // infer from interest level
      "tags": string[],                  // optional free-form tags you noticed
      "needs_review": boolean,           // true if the row was incomplete / ambiguous so the admin should sanity-check
      "review_reason": string | null     // short reason when needs_review=true
    }
  ]
}

Rules:
- ALWAYS output strict JSON, no prose, no markdown fences.
- If a field is missing, use null (don't fabricate). Exception: "source" + "scenario" should ALWAYS be filled — infer from context. "priority" defaults to "normal" unless evidence suggests otherwise. "temperature" defaults to "Warm".
- If multiple leads are in one row (rare), split them.
- If the data is clearly NOT a lead (e.g. header row, blank line, totals), skip it — don't include it.
- If a row has only a partial name + phone, that's still a valid lead. Set needs_review=true.
- "source" should reflect the acquisition method/channel (e.g. "LinkedIn DM list", "Web form Oct 2025", "Conference booth - SaaStr 2026", "Cold scrape - Apollo"). Pick what fits the context.
- "scenario" is what an agent needs to know to call this lead intelligently: their situation, what they want, any constraints, why they're a fit. NOT a list of fields.
- Mark "priority": "urgent" only when there's a real signal — words like ASAP, deadline-driven, decision in N days, contract expiring, currently in pain.`;

export type ExtractedLead = {
  name: string;
  company: string | null;
  title: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  industry: string | null;
  service_interest: string | null;
  source: string;
  scenario: string;
  priority: "urgent" | "high" | "normal" | "low";
  temperature: "Hot" | "Warm" | "Cold";
  tags: string[];
  needs_review: boolean;
  review_reason: string | null;
};

export async function extractLeads(rawText: string): Promise<ExtractedLead[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY missing");

  // Cap context per call. If the upload is bigger, split into batches.
  const CHUNK_CHARS = 80_000;
  const chunks: string[] = [];
  for (let i = 0; i < rawText.length; i += CHUNK_CHARS) {
    chunks.push(rawText.slice(i, i + CHUNK_CHARS));
  }

  const allLeads: ExtractedLead[] = [];

  for (const chunk of chunks) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8192,
        system: SYSTEM_PROMPT,
        messages: [
          { role: "user", content: `Raw lead data:\n\n${chunk}` },
        ],
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Anthropic ${res.status}: ${text.slice(0, 300)}`);
    }

    const data = await res.json();
    const text: string = data.content?.[0]?.text ?? "";
    const cleaned = text.replace(/^```json\s*|\s*```$/g, "").trim();
    let parsed: { leads?: ExtractedLead[] } = {};
    try { parsed = JSON.parse(cleaned); }
    catch { throw new Error(`AI returned non-JSON. First 200 chars: ${cleaned.slice(0, 200)}`); }
    if (Array.isArray(parsed.leads)) allLeads.push(...parsed.leads);
  }

  return allLeads;
}
