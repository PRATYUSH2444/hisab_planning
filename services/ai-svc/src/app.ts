import type { AiCard, AiChatResponse, Category, DiscoveryCategory, OcrReceiptResult } from "@hisab/contracts";
import { normalizeOcrResult, parseReceiptText } from "@hisab/core";
import { searchPlaces } from "@hisab/discovery-svc";
import { getReceiptBytes, userCanAccessReceipt } from "@hisab/ledger-svc";
import { ApiError, attachErrorHandler, readRawJson, requireUserId, type ServiceEnv } from "@hisab/service-kit";
import { loadTripForUser } from "@hisab/trip-svc";
import { Hono } from "hono";

function parseExpenseFromPrompt(message: string, defaultCurrency: string): AiCard | null {
  const cleaned = message.replace(/\bday\s*\d+\b/gi, " ");
  const matches = [...cleaned.matchAll(/\b(\d+(?:[.,]\d{1,2})?)\b/g)];
  const lastMatch = matches.at(-1);
  if (!lastMatch) return null;
  const raw = Number(lastMatch[1]!.replace(",", ""));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const amount = Math.round(raw * 100);
  const lower = message.toLowerCase();
  let category: Category = "general";
  if (/lunch|dinner|breakfast|cafe|food|tea|coffee|chai/.test(lower)) category = "food";
  else if (/cab|taxi|uber|ola|auto|bus|train|flight/.test(lower)) category = "travel";
  else if (/hotel|stay|hostel|room/.test(lower)) category = "stay";
  else if (/fuel|petrol|diesel/.test(lower)) category = "fuel";

  return {
    kind: "expense",
    draft: {
      description: message.slice(0, 60).trim(),
      amount,
      currency: defaultCurrency,
      category,
    },
  };
}

export function createAiApp() {
  const app = new Hono<ServiceEnv>();

  app.get("/health", (c) => c.json({ ok: true, service: "ai-svc" }));

  app.post("/ai/chat", async (c) => {
    const userId = requireUserId(c);
    const body = await readRawJson(c);
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) throw new ApiError(400, "invalid_input");
    const tripId = typeof body.tripId === "string" ? body.tripId : undefined;
    const trip = tripId ? await loadTripForUser(tripId, userId) : null;
    const destination = trip?.destination || trip?.name || "Goa";
    const currency = trip?.currency ?? "INR";

    const lower = message.toLowerCase();
    const cards: AiCard[] = [];
    let reply = "";

    // 1. Expense logging intent
    if (/\b(paid|spent|split|bill|expense)\b/.test(lower) && /\d/.test(lower)) {
      const card = parseExpenseFromPrompt(message, currency);
      if (card) {
        cards.push(card);
        reply = "Here is the expense draft ready to split with your group:";
        return c.json<AiChatResponse>({ reply, cards });
      }
    }

    // 2. Itinerary planning intent
    if (/\b(plan|itinerary|schedule|day\s*\d)\b/.test(lower)) {
      const [stays, foods, explores] = await Promise.all([
        searchPlaces({ query: destination, category: "stay" }),
        searchPlaces({ query: destination, category: "food", vegOnly: lower.includes("veg") }),
        searchPlaces({ query: destination, category: "explore" }),
      ]);
      cards.push({
        kind: "itinerary",
        days: [
          {
            dayNumber: 1,
            items: [
              ...(stays[0]
                ? [{
                    dayNumber: 1,
                    sortOrder: 1,
                    type: "stay" as const,
                    title: `Check-in: ${stays[0].name}`,
                    placeId: stays[0].placeId,
                    address: stays[0].address,
                    lat: stays[0].lat,
                    lng: stays[0].lng,
                    phone: stays[0].phone,
                    priceEstimate: stays[0].priceLabel,
                    rating: stays[0].rating,
                    startTime: "12:00",
                  }]
                : []),
              ...(foods[0]
                ? [{
                    dayNumber: 1,
                    sortOrder: 2,
                    type: "food" as const,
                    title: `Lunch: ${foods[0].name}`,
                    placeId: foods[0].placeId,
                    address: foods[0].address,
                    lat: foods[0].lat,
                    lng: foods[0].lng,
                    phone: foods[0].phone,
                    priceEstimate: foods[0].priceLabel,
                    rating: foods[0].rating,
                    startTime: "13:30",
                  }]
                : []),
              ...(explores[0]
                ? [{
                    dayNumber: 1,
                    sortOrder: 3,
                    type: "explore" as const,
                    title: explores[0].name,
                    placeId: explores[0].placeId,
                    address: explores[0].address,
                    lat: explores[0].lat,
                    lng: explores[0].lng,
                    phone: explores[0].phone,
                    priceEstimate: explores[0].priceLabel,
                    rating: explores[0].rating,
                    startTime: "17:00",
                  }]
                : []),
            ],
          },
        ],
      });
      reply = `Here is a structured Day 1 plan for ${destination}. Tap "Apply to Trip Plan" to save it:`;
      return c.json<AiChatResponse>({ reply, cards });
    }

    // 3. Discovery intent (Stays / Food / Explore)
    let category: DiscoveryCategory = "explore";
    if (/\b(hotel|stay|hostel|resort|room|villa)\b/.test(lower)) category = "stay";
    else if (/\b(lunch|dinner|breakfast|eat|food|cafe|restaurant|veg|thali|coffee)\b/.test(lower)) category = "food";

    const items = await searchPlaces({
      query: destination,
      category,
      vegOnly: lower.includes("veg"),
    });
    cards.push({ kind: "places", items });
    reply = `Top ${category} picks in ${destination} with ratings, review insights, and 1-tap Call & Maps:`;

    return c.json<AiChatResponse>({ reply, cards });
  });

  app.post("/ai/ocr-receipt", async (c) => {
    const userId = requireUserId(c);
    const body = await readRawJson(c);
    const r2Key = typeof body.r2Key === "string" ? body.r2Key : "";
    const rawText = typeof body.text === "string" ? body.text : "";
    const currency = typeof body.currency === "string" ? body.currency : "INR";
    const clientSource = body.source === "tesseract" ? "tesseract" : "regex";
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    let imageBase64 = typeof body.imageBase64 === "string" ? body.imageBase64.replace(/^data:[^;]+;base64,/, "") : "";
    let mimeType = typeof body.mimeType === "string" && body.mimeType.startsWith("image/") ? body.mimeType : "image/jpeg";
    if (!imageBase64 && r2Key) {
      if (!(await userCanAccessReceipt(r2Key, userId))) {
        throw new ApiError(404, "not_found");
      }
      const stored = await getReceiptBytes(r2Key);
      if (stored) {
        imageBase64 = Buffer.from(stored.bytes).toString("base64");
        mimeType = stored.contentType || mimeType;
      }
    }

    const geminiInstruction = [
      `Extract ALL structured receipt / invoice data into JSON with keys:`,
      `{"merchant":string,"address":string,"phone":string,"invoiceNo":string,"tableNo":string,"customerName":string,"paymentMode":string,"gstin":string,"date":"YYYY-MM-DD","time":"HH:MM","currency":"${currency}","items":[{"name":string,"qty":number,"unitPriceMinor":integer,"priceMinor":integer}],"subtotalMinor":integer,"taxBreakdown":[{"label":string,"ratePct":number,"amountMinor":integer}],"taxMinor":integer,"tipMinor":integer,"discountMinor":integer,"totalMinor":integer}.`,
      `Rules:`,
      `1. Extract merchant/restaurant name, full street address+PIN ONLY into "merchant"/"address", contact/phone ONLY into "phone", invoice/receipt number ONLY into "invoiceNo", table number ONLY into "tableNo", customer name ONLY into "customerName", payment mode (e.g. cash, upi, card) ONLY into "paymentMode", GSTIN ONLY into "gstin", date as "YYYY-MM-DD" ONLY into "date", and time (e.g. "15:46") ONLY into "time" — NEVER put metadata inside "items".`,
      `2. Merge wrapped multi-line dish names into one clean item (e.g. "1 x Paneer Butter" + "Masala" -> name "Paneer Butter Masala").`,
      `3. Merge wrapped metadata labels (e.g. "RECEIPT NO - INV-2026-6016", "PAYMENT MODE - cash").`,
      `4. Every monetary value MUST be an integer in minor units (e.g. ₹538.00 = 53800, ₹3,647.00 = 364700, ₹328.23 = 32823, ₹0.00 = 0).`,
      `5. For each item, "qty" is integer quantity, "unitPriceMinor" is single-unit price, and "priceMinor" is line total.`,
      `6. Include individual tax lines (e.g. CGST 9%, SGST 9%) in "taxBreakdown" and set "taxMinor" to the sum of all taxes.`,
      `7. Verify subtotalMinor + taxMinor + tipMinor - discountMinor equals totalMinor.`,
    ].join("\n");

    const callGeminiReceipt = async (parts: Record<string, unknown>[]): Promise<OcrReceiptResult | null> => {
      if (!apiKey) return null;
      for (const model of ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite"]) {
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
              }),
              signal: AbortSignal.timeout(15_000),
            },
          );
          if (!res.ok) {
            const errTxt = await res.text().catch(() => "");
            console.error(`[ai-svc] Gemini ${model} HTTP ${res.status}: ${errTxt.slice(0, 180)}`);
            continue;
          }
          const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
          let text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
          if (!text) continue;
          text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
          const parsed = JSON.parse(text) as Record<string, unknown>;
          const normalized = normalizeOcrResult(parsed, currency, "gemini");
          if (normalized.items.length > 0 || normalized.totalMinor > 0) {
            return normalized;
          }
        } catch (err) {
          console.error(`Gemini (${model}) receipt extraction failed, trying fallback`, err);
        }
      }
      return null;
    };

    const mergeWithDeterministicMetadata = (primary: OcrReceiptResult): OcrReceiptResult => {
      if (!rawText.trim()) return primary;
      const fallback = parseReceiptText(rawText, currency);
      return {
        ...primary,
        address: primary.address ?? fallback.address,
        phone: primary.phone ?? fallback.phone,
        invoiceNo: primary.invoiceNo ?? fallback.invoiceNo,
        tableNo: primary.tableNo ?? fallback.tableNo,
        customerName: primary.customerName ?? fallback.customerName,
        paymentMode: primary.paymentMode ?? fallback.paymentMode,
        gstin: primary.gstin ?? fallback.gstin,
        time: primary.time ?? fallback.time,
        taxBreakdown: primary.taxBreakdown?.length ? primary.taxBreakdown : fallback.taxBreakdown,
      };
    };

    // 1. Prefer Gemini Vision directly on receipt image when GEMINI_API_KEY is configured
    if (apiKey && imageBase64) {
      const visionResult = await callGeminiReceipt([
        { inlineData: { mimeType, data: imageBase64 } },
        { text: geminiInstruction },
      ]);
      if (visionResult) return c.json<OcrReceiptResult>(mergeWithDeterministicMetadata(visionResult));
    }

    // 2. If only text was sent and Gemini is configured, use Gemini structured parsing
    if (apiKey && rawText.trim()) {
      const textResult = await callGeminiReceipt([
        { text: `${geminiInstruction}\n\nReceipt text:\n${rawText}` },
      ]);
      if (textResult) return c.json<OcrReceiptResult>(mergeWithDeterministicMetadata(textResult));
    }

    // 3. Deterministic zero-cost parser fallback for client-side Tesseract OCR or pasted bill text
    if (rawText.trim()) {
      const parsed = parseReceiptText(rawText, currency);
      return c.json<OcrReceiptResult>({
        ...parsed,
        extractionSource: clientSource,
      });
    }

    // 4. No readable text extracted and no vision provider configured
    throw new ApiError(400, "ocr_unreadable");
  });

  return attachErrorHandler(app);
}
