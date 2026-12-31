import { Category } from "./models.js";

// Gemini-কে ডাকে। ফাঁকা বা সার্ভার-ত্রুটির উত্তর এলে একবার আবার চেষ্টা করে।
async function askGemini(system, messages) {
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      }),
      signal: AbortSignal.timeout(30000),
    });

    const raw = await response.text();
    console.log(`Gemini try ${attempt}: status ${response.status}, ${raw.length} chars`, raw.slice(0, 200));

    if ((response.status >= 500 || !raw) && attempt === 1) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    if (!raw) throw new Error(`Empty reply (HTTP ${response.status})`);

    const data = JSON.parse(raw);
    if (!response.ok) throw new Error(data.error?.message || `HTTP ${response.status}`);
    const reply = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
    if (!reply) throw new Error("No text in reply");
    return reply;
  }
}

export function aiRoutes(app, auth) {
  app.post("/api/ai/chat", auth("customer"), async (req, res) => {
    const messages = Array.isArray(req.body.messages) ? req.body.messages.slice(-9) : [];
    const valid = messages.at(-1)?.role === "user" && messages.every((m) =>
      ["user", "model"].includes(m?.role) && typeof m.text === "string" && m.text.length <= 4000);
    if (!valid) return res.status(400).json({ message: "Invalid message" });

    const categories = await Category.find({ active: true });
    const system = `You are EcoSort's recycling assistant.
Help with waste categories, how plastic, paper, glass and metal are recycled, and waste reduction.
Accepted categories now: ${categories.map((c) => `${c.name} (${c.examples || ""}, ${c.pricePerKg} BDT/kg)`).join("; ")}.
Process: customer requests, admin approves, operator schedules and collects, customer pays, waste is recycled.
To request: open Dashboard > New pickup.
You cannot see any user's records, payments or platform statistics. Never invent them; send the user to the dashboard.
For batteries, chemicals or medical waste, say to use a proper hazardous waste service unless listed above.
Keep answers short and reply in the user's language.`;

    try {
      res.json({ reply: await askGemini(system, messages) });
    } catch (err) {
      console.error("Gemini error:", err.message);
      res.status(502).json({ message: "Assistant is not available now. Please try again." });
    }
  });
}