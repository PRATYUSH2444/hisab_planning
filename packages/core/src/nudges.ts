export type NudgeScenario = "friendly_ask" | "gentle_second" | "final_headsup" | "thank_you";
export type NudgeTone = "friendly" | "funny" | "formal";
export type NudgeLang = "en" | "hi" | "hinglish";

export interface NudgeRenderParams {
  scenario: NudgeScenario;
  tone: NudgeTone;
  lang: NudgeLang;
  friendName: string;
  amountText?: string;
  context?: string;
  payLink?: string | null;
  seed?: number;
}

const TEMPLATES: Record<NudgeScenario, Record<NudgeTone, Record<NudgeLang, string[]>>> = {
  friendly_ask: {
    friendly: {
      en: [
        "Hey {name}, just a quick note — our {context} split comes to {amount}. Whenever you get a minute!{linkPart}",
        "Hi {name}! Sharing the total for {context}: {amount}. No rush, pay whenever convenient.{linkPart}",
        "Hey {name}, hope your day is going well! Settling up for {context} — {amount} on your side.{linkPart}",
      ],
      hi: [
        "नमस्ते {name}, {context} का हिसाब {amount} हुआ है। जब भी सुविधा हो तब भेज देना।{linkPart}",
        "हाय {name}! {context} में आपका हिस्सा {amount} है। आराम से अपनी सुविधा से पे कर देना।{linkPart}",
        "अरे {name}, {context} के कुल {amount} बनते हैं। समय मिलने पर सेटल कर लेना।{linkPart}",
      ],
      hinglish: [
        "Hey {name}, {context} ka total {amount} banta hai. Jab bhi free ho tab bhej dena!{linkPart}",
        "Hi {name}! {context} ka hisab share kar raha hoon — {amount} hai aapki side se. No rush!{linkPart}",
        "Arre {name}, {context} ka hisab clear karna tha — {amount} hai. Time mile toh dekh lena.{linkPart}",
      ],
    },
    funny: {
      en: [
        "Hey {name}! Splitting {context} came to {amount}. Even my spreadsheet is politely clearing its throat.{linkPart}",
        "Hi {name}, your share for {context} is {amount} — good vibes already paid in full, just the math left!{linkPart}",
        "Hey {name}, the calculator says {amount} for {context}. Sending good chai karma with this link.{linkPart}",
      ],
      hi: [
        "अरे {name}, {context} का {amount} बाकी है — मेरी डायरी आज भी बड़ा इंतज़ार कर रही है!{linkPart}",
        "हाय {name}! {context} में {amount} बने हैं। चाय के साथ हिसाब भी मीठा कर लें?{linkPart}",
        "नमस्ते {name}, {context} का हिसाब {amount} है — ऐप ने याद दिलाया, मैंने नहीं!{linkPart}",
      ],
      hinglish: [
        "Hey {name}, {context} ka {amount} banta hai — Hisab app ne politely yaad dilaya hai!{linkPart}",
        "Hi {name}! {context} mein {amount} hai tumhari side se. Chai peene se pehle settle kar lein?{linkPart}",
        "Arre {name}, {context} ka {amount} pending hai — calculator bhi bol raha hai 'all good, bas ek tap'!{linkPart}",
      ],
    },
    formal: {
      en: [
        "Hello {name}, sharing the summary for {context}. Your share is {amount}. Please settle when convenient.{linkPart}",
        "Hi {name}, this is a quick summary for {context}: the balance on your side is {amount}.{linkPart}",
        "Hello {name}, following up with the details for {context} ({amount}). Thank you in advance.{linkPart}",
      ],
      hi: [
        "नमस्ते {name}, {context} के खर्च का विवरण साझा कर रहा हूँ। आपका हिस्सा {amount} है। कृपया सुविधा अनुसार भुगतान करें।{linkPart}",
        "नमस्कार {name}, {context} के लिए {amount} का हिसाब लंबित है। समय मिलने पर निपटाने की कृपा करें।{linkPart}",
        "हाय {name}, {context} का कुल शेष {amount} है। धन्यवाद।{linkPart}",
      ],
      hinglish: [
        "Hello {name}, {context} ke hisab ka summary share kar raha hoon — aapka share {amount} hai.{linkPart}",
        "Hi {name}, {context} ke liye {amount} pending hai. Apni suvidha ke hisab se settle kar dijiyega.{linkPart}",
        "Hello {name}, {context} ({amount}) ka details bhej raha hoon. Dhanyavaad.{linkPart}",
      ],
    },
  },
  gentle_second: {
    friendly: {
      en: [
        "Hey {name}, floating this back up in case it slipped down the chat — {amount} for {context}.{linkPart}",
        "Hi {name}, gentle ping on {context} ({amount}) whenever you get two minutes.{linkPart}",
        "Hey {name}! Checking in on our {context} balance of {amount} — hope everything's good!{linkPart}",
      ],
      hi: [
        "हाय {name}, चैट में नीचे चला गया हो तो फिर से याद दिला रहा हूँ — {context} के {amount} हैं।{linkPart}",
        "नमस्ते {name}, बस एक छोटा सा रिमाइंडर: {context} का {amount} अभी बाकी है।{linkPart}",
        "अरे {name}, जब समय मिले तो {context} वाले {amount} देख लेना। धन्यवाद!{linkPart}",
      ],
      hinglish: [
        "Hey {name}, chat mein neeche chala gaya hoga isliye ping kar raha hoon — {context} ke {amount} hain.{linkPart}",
        "Hi {name}, bas ek gentle reminder {context} ({amount}) ke liye. Jab free ho dekh lena!{linkPart}",
        "Arre {name}, {context} wala {amount} check kar lena jab 2 minute mile.{linkPart}",
      ],
    },
    funny: {
      en: [
        "Hey {name}, giving our {context} tab ({amount}) a tiny bump so it doesn't get lonely.{linkPart}",
        "Hi {name}! Remember {context}? Neither does my wallet, which is why Hisab reminded us both: {amount}.{linkPart}",
        "Hey {name}, second gentle nudge for {context} ({amount}) — zero pressure, high appreciation!{linkPart}",
      ],
      hi: [
        "अरे {name}, {context} वाला {amount} फिर से नमस्ते बोल रहा है! आराम से निपटा देना।{linkPart}",
        "हाय {name}! {context} के {amount} चैट में गुम हो गए थे, सोचा ऊपर ला दूँ।{linkPart}",
        "नमस्ते {name}, ऐप ने कहा एक प्यारा सा रिमाइंडर भेज दो — {context}: {amount}!{linkPart}",
      ],
      hinglish: [
        "Hey {name}, {context} wala {amount} phir se hi bol raha hai — chat mein kho gaya tha shayad!{linkPart}",
        "Hi {name}! {context} ke {amount} ka chhota sa bump — zero pressure, bas yaad dila raha tha.{linkPart}",
        "Arre {name}, second ping for {context} ({amount}) — ek tap aur hisab barabar!{linkPart}",
      ],
    },
    formal: {
      en: [
        "Hello {name}, a polite follow-up regarding {amount} for {context}. Please let me know once settled.{linkPart}",
        "Hi {name}, following up on our earlier note for {context} — the remaining balance is {amount}.{linkPart}",
        "Hello {name}, kindly sharing the link again for {context} ({amount}) for your convenience.{linkPart}",
      ],
      hi: [
        "नमस्ते {name}, {context} के {amount} के संदर्भ में एक विनम्र अनुस्मारक। सुविधा होने पर कृपया निपटाएँ।{linkPart}",
        "नमस्कार {name}, {context} का {amount} शेष है। भुगतान होने पर कृपया सूचित करें।{linkPart}",
        "हाय {name}, {context} ({amount}) का लिंक आपकी सुविधा के लिए पुनः भेज रहा हूँ।{linkPart}",
      ],
      hinglish: [
        "Hello {name}, {context} ke {amount} ke liye ek polite follow-up. Settle hone par bata dijiyega.{linkPart}",
        "Hi {name}, pichle note par follow-up kar raha hoon — {context} ka balance {amount} hai.{linkPart}",
        "Hello {name}, {context} ({amount}) ka link phir se share kar raha hoon. Dhanyavaad.{linkPart}",
      ],
    },
  },
  final_headsup: {
    friendly: {
      en: [
        "Hey {name}, closing out my monthly Hisab this week — could we wrap up {amount} for {context}? Thanks so much!{linkPart}",
        "Hi {name}, tidying up {context} accounts soon; would really help to settle {amount} when you can.{linkPart}",
        "Hey {name}, quick heads-up before the weekend — let's clear {amount} for {context} if you get a moment.{linkPart}",
      ],
      hi: [
        "हाय {name}, इस हफ्ते महीने का हिसाब बंद कर रहा हूँ — {context} के {amount} हो सकें तो बढ़िया रहेगा। धन्यवाद!{linkPart}",
        "नमस्ते {name}, {context} का हिसाब पूरा करने में मदद होगी अगर {amount} आजकल में भेज दें।{linkPart}",
        "अरे {name}, एक छोटा सा अपडेट — समय मिले तो {context} के {amount} क्लियर कर लेना।{linkPart}",
      ],
      hinglish: [
        "Hey {name}, is week apna monthly hisab close kar raha hoon — {context} ke {amount} wrap up kar lein? Thanks!{linkPart}",
        "Hi {name}, {context} ka account close karna tha — {amount} settle kar doge toh badi help hogi.{linkPart}",
        "Arre {name}, ek quick heads-up: time mile toh {context} ke {amount} clear kar dena yaar.{linkPart}",
      ],
    },
    funny: {
      en: [
        "Hey {name}, closing out the month's books so future-us can celebrate guilt-free! {amount} left for {context}.{linkPart}",
        "Hi {name}, doing month-end cleanup on Hisab — help me turn {context} ({amount}) into a shiny green checkmark!{linkPart}",
        "Hey {name}, my month-end budget is waving at {amount} for {context} — let's wrap it up when free!{linkPart}",
      ],
      hi: [
        "अरे {name}, महीने के अंत की सफाई चल रही है — {context} के {amount} पर हरा टिक लगवा दो!{linkPart}",
        "हाय {name}! बजट बंद करने से पहले {context} के {amount} सेटल कर लें तो पार्टी पक्की!{linkPart}",
        "नमस्ते {name}, हिसाब किताब को थोड़ा आराम देते हैं — {context} का {amount} बाकी है।{linkPart}",
      ],
      hinglish: [
        "Hey {name}, month-end cleanup chal raha hai — {context} ({amount}) par green tick lagwa do please!{linkPart}",
        "Hi {name}! Books close karne se pehle {context} ka {amount} settle kar lein taaki next plan smooth ho!{linkPart}",
        "Arre {name}, monthly hisab ko wrap up karna hai — {context} ke {amount} bache hain.{linkPart}",
      ],
    },
    formal: {
      en: [
        "Hello {name}, I am reconciling balances for the period. Would appreciate settling {amount} for {context} at your earliest convenience.{linkPart}",
        "Hi {name}, a kind heads-up that {amount} for {context} remains open as we close out this cycle.{linkPart}",
        "Hello {name}, please find the link below to clear the remaining {amount} for {context}. Thank you.{linkPart}",
      ],
      hi: [
        "नमस्ते {name}, इस अवधि का हिसाब पूरा किया जा रहा है। कृपया {context} के {amount} शीघ्र निपटाने की कृपा करें।{linkPart}",
        "नमस्कार {name}, {context} की शेष राशि {amount} के समापन के लिए विनम्र अनुरोध। धन्यवाद।{linkPart}",
        "हाय {name}, {context} का शेष {amount} निपटाने हेतु विवरण नीचे है। आभार।{linkPart}",
      ],
      hinglish: [
        "Hello {name}, is cycle ka hisab close kar rahe hain. {context} ka {amount} jald settle kar dein toh dhanyavaad.{linkPart}",
        "Hi {name}, ek vinamra heads-up ki {context} ke {amount} abhi open hain. Please check when free.{linkPart}",
        "Hello {name}, {context} ke remaining {amount} clear karne ke liye link neeche hai. Thank you.{linkPart}",
      ],
    },
  },
  thank_you: {
    friendly: {
      en: [
        "Got it, thanks {name}! Marked {amount} for {context} as settled.",
        "Received {amount} for {context} — appreciate it, {name}!",
        "Thanks so much {name}, all squared up on {context} ({amount})!",
      ],
      hi: [
        "मिल गए, धन्यवाद {name}! {context} के {amount} सेटल कर दिए हैं।",
        "{context} के {amount} प्राप्त हुए — बहुत शुक्रिया {name}!",
        "बहुत धन्यवाद {name}, {context} ({amount}) का पूरा हिसाब बराबर हो गया!",
      ],
      hinglish: [
        "Mil gaya, thanks {name}! {context} ke {amount} settled mark kar diye hain.",
        "{context} ke {amount} receive ho gaye — thanks a lot {name}!",
        "Bahut shukriya {name}, {context} ({amount}) ab bilkul clear hai!",
      ],
    },
    funny: {
      en: [
        "Boom! {amount} landed safely for {context}. Thanks {name}, spreadsheet is smiling!",
        "All squared up ({amount} for {context})! Thanks {name}, balance = 0, friendship = 100.",
        "Confirmed {amount} for {context} — zero pending, 100% vibes, thanks {name}!",
      ],
      hi: [
        "बूम! {context} के {amount} सुरक्षित मिल गए। धन्यवाद {name}, हिसाब अब मुस्कुरा रहा है!",
        "{context} ({amount}) क्लियर! धन्यवाद {name}, बैलेंस ज़ीरो और दोस्ती सौ!",
        "पक्का! {context} के {amount} आ गए — बहुत बढ़िया {name}!",
      ],
      hinglish: [
        "Boom! {context} ke {amount} safely aa gaye. Thanks {name}, Hisab khush hai!",
        "All clear ({amount} for {context})! Thanks {name}, balance 0, friendship 100!",
        "Confirm kar diya {amount} for {context} — ekdum mast, thanks {name}!",
      ],
    },
    formal: {
      en: [
        "Thank you {name}, confirming receipt of {amount} for {context}. The balance has been updated.",
        "Hi {name}, payment of {amount} for {context} is confirmed. Thank you.",
        "Received {amount} for {context} with thanks, {name}. Everything is settled.",
      ],
      hi: [
        "धन्यवाद {name}, {context} के {amount} की प्राप्ति की पुष्टि की जाती है। हिसाब अपडेट हो गया है।",
        "नमस्ते {name}, {context} के लिए {amount} का भुगतान कन्फर्म हो गया है। धन्यवाद।",
        "{context} के {amount} प्राप्त हुए, धन्यवाद {name}। सभी खाते बराबर हैं।",
      ],
      hinglish: [
        "Thank you {name}, {context} ke {amount} receive hone ki confirmation de raha hoon. Balance update ho gaya hai.",
        "Hi {name}, {context} ke liye {amount} ka payment confirm ho gaya hai. Dhanyavaad.",
        "Received {amount} for {context}, thanks {name}. Sab settle ho gaya hai.",
      ],
    },
  },
};

const DEFAULT_CONTEXT: Record<NudgeLang, string> = {
  en: "our Hisab",
  hi: "हमारा हिसाब",
  hinglish: "hamara Hisab",
};

/** Disallowed shaming, threatening, or guilt-tripping language patterns across EN / Hinglish / HI. */
export const BANNED_SHAME_PATTERNS: RegExp[] = [
  /\bbroke\b/i,
  /\bcheap\b/i,
  /\bpathetic\b/i,
  /\bshame(ful|less)?\b/i,
  /\bembarrass(ing|ed)?\b/i,
  /\bdefaulter?\b/i,
  /\bscam(mer)?\b/i,
  /\bfraud\b/i,
  /\bthief\b/i,
  /\bsteal(ing)?\b/i,
  /\bbeg(ging)?\b/i,
  /\bdesperate\b/i,
  /\blegal action\b/i,
  /\bcourt\b/i,
  /\bpolice\b/i,
  /\btell everyone\b/i,
  /\bbesharam\b/i,
  /\bkanjoos\b/i,
  /\bbhikari\b/i,
  /\bbeizzat/i,
  /\bsharm\b/i,
  /बेशर्म/,
  /कंजूस/,
  /भीख/,
  /भिखारी/,
  /चोर/,
  /धोखा/,
  /शर्म/,
  /बेइज्जत/,
];

export function renderNudgeMessage(params: NudgeRenderParams): string {
  const variants = TEMPLATES[params.scenario][params.tone][params.lang];
  const idx = Math.abs(params.seed ?? 0) % variants.length;
  const tpl = variants[idx]!;
  const safeName = params.friendName.trim() || "friend";
  const safeAmount = params.amountText?.trim() || "";
  const safeContext = params.context?.trim() || DEFAULT_CONTEXT[params.lang];
  const linkPart = params.payLink?.trim() ? `\n${params.payLink.trim()}` : "";

  return tpl
    .replaceAll("{name}", safeName)
    .replaceAll("{amount}", safeAmount)
    .replaceAll("{context}", safeContext)
    .replaceAll("{linkPart}", linkPart)
    .trim();
}

export function listAllNudgeTemplates(): Array<{
  scenario: NudgeScenario;
  tone: NudgeTone;
  lang: NudgeLang;
  index: number;
  template: string;
}> {
  const out: Array<{
    scenario: NudgeScenario;
    tone: NudgeTone;
    lang: NudgeLang;
    index: number;
    template: string;
  }> = [];
  for (const [scenario, byTone] of Object.entries(TEMPLATES) as Array<
    [NudgeScenario, Record<NudgeTone, Record<NudgeLang, string[]>>]
  >) {
    for (const [tone, byLang] of Object.entries(byTone) as Array<
      [NudgeTone, Record<NudgeLang, string[]>]
    >) {
      for (const [lang, list] of Object.entries(byLang) as Array<[NudgeLang, string[]]>) {
        list.forEach((template, index) => {
          out.push({ scenario, tone, lang, index, template });
        });
      }
    }
  }
  return out;
}

export function validateNudgeCatalog(): string[] {
  const violations: string[] = [];
  for (const entry of listAllNudgeTemplates()) {
    if (!entry.template.includes("{name}") || !entry.template.includes("{amount}")) {
      violations.push(
        `${entry.scenario}/${entry.tone}/${entry.lang}#${entry.index}: missing {name} or {amount} placeholder`,
      );
    }
    if (entry.scenario !== "thank_you" && !entry.template.includes("{linkPart}")) {
      violations.push(
        `${entry.scenario}/${entry.tone}/${entry.lang}#${entry.index}: ask/reminder template missing {linkPart}`,
      );
    }
    for (const pat of BANNED_SHAME_PATTERNS) {
      if (pat.test(entry.template)) {
        violations.push(
          `${entry.scenario}/${entry.tone}/${entry.lang}#${entry.index}: matched banned pattern ${pat.source}`,
        );
      }
    }
  }
  return violations;
}

export function buildWhatsAppUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
