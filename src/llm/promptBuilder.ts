import { ArticleGenerationInput, RiskPrognosisGenerationInput } from "./adapter";
import { SUSTAINED_RISK_STREAK_THRESHOLD } from "../verity/trend";

/**
 * Single source of truth for the article-generation prompt, shared by
 * every real LLM provider (Anthropic, OpenAI, ...). Before this existed,
 * adding a field like titleTag/contentType meant editing near-identical
 * prompt text in every provider file separately -- a guaranteed way for
 * providers to quietly drift out of sync with each other. The mock
 * provider doesn't use this (it never calls an LLM), but every real
 * provider should route through here rather than building its own prompt.
 */
export function buildArticleDraftPrompt(input: ArticleGenerationInput): string {
  const { org, brief } = input;

  const contentTypeGuidance: Record<string, string> = {
    guide: "a comprehensive guide format",
    comparison: "a comparison format that weighs the leading approaches/options directly against each other",
    listicle: "a scannable, list-first format leading with the most important points",
    faq: "a format organized around the specific questions a reader would ask, not a single narrative",
    how_to: "a step-by-step, numbered-sequence how-to format",
    other: "whichever format best fits the topic",
  };
  const contentType = brief.contentType || "guide";

  // Added 2026-09-16 after a real user caught it directly: near every
  // existing article on the live site had converged on the exact same
  // "<Topic>: A Practical/Complete/Plain-Language Guide for <Audience>"
  // shape, which reads as templated across an index page even though each
  // individual title looks fine in isolation. Each generation call is
  // independent (no visibility into other articles' titles), so the fix
  // has to be a stronger per-call instruction, not a dedup check against
  // past titles. Names concrete personas instead of the generic "Housing
  // Providers" every title had been defaulting to.
  const titleInstruction = `Write a specific, creative H1/title for the "title" field. Do NOT default to a generic "<Topic>: A Guide for <Audience>" formula, and do NOT lean on "Ultimate Guide," "Complete Guide," "Practical Guide," or "Plain-Language Guide" as a crutch suffix -- that exact shape is already overused across this site's other articles and reads as templated the moment two of them sit next to each other on an index page. Instead: name the specific reader this piece actually serves where it sharpens the title -- e.g. "for Asset Directors," "for Retrofit Contractors," "for Compliance Teams," "for Housing Association Boards" -- rather than the generic "Housing Providers" used everywhere else, and prefer leading with the real stake (a number, a deadline, a consequence, a decision, a genuine question) over the word "guide" itself. "Guide" may still appear if it's genuinely the most natural word for this specific topic, but it should never be the default scaffold.`;
  const titleTagInstruction = `Also write a concise SEO title tag for the "titleTag" field (ideally under ~60 characters) -- it may be phrased slightly differently or more compactly than the H1.`;

  const trustedSourcesBlock = brief.trustedSources?.length
    ? `\nAllowed citation URLs (real, verified UK property-compliance publishers for this topic — gov.uk, HSE, legislation.gov.uk, BSI standards, regulators). You MUST cite at least 2 of these as entries in the "sources" field, picking the ones most topically relevant to the article. Use the URL exactly as given. Do NOT invent new source URLs; if none of these fits a specific claim, cite the closest one by topic rather than fabricating.\n${brief.trustedSources
        .map((r, i) => `  ${i + 1}. ${r.title} — ${r.url}`)
        .join("\n")}\n`
    : "";

  const referenceSourcesBlock = brief.referenceSources?.length
    ? `\nExisting content this organization already wrote and published elsewhere (e.g. a LinkedIn article) -- this is real, genuine source material, not something to invent around. Expand on it into the fuller structure required below, stay factually consistent with what it says, and do not simply restate or lightly reword it -- this needs to be a genuinely fuller, better-structured piece for the website, not a repost. If a reference has a URL, cite it as a source with a title like "Originally explored in: <reference title>" and that exact URL.\n${brief.referenceSources
        .map((r, i) => `--- Reference ${i + 1}: "${r.title}"${r.sourceUrl ? ` (${r.sourceUrl})` : ""} ---\n${r.content}`)
        .join("\n\n")}\n`
    : "";

  const schemaInstructions = `
Return ONLY valid JSON matching this TypeScript shape, no prose outside the JSON:

{
  "title": string,                // the on-page H1
  "titleTag": string,              // SEO <title> tag -- may be phrased shorter/differently from the H1, aim for under ~60 characters
  "bluf": string,                 // 2-3 sentence answer-first opening
  "threeThings": string[3],       // "three things to know" bullets
  "keyTakeaways": {"point": string, "detail": string}[4-6],
  "sections": {"heading": string, "content": string, "proTip"?: string}[5-7],
  "productTieIn": {"heading": string, "content": string},
  "sources": {"title": string, "url": string}[2+],  // At least 2 citations. Use URLs from the "Allowed citation URLs" list above (and/or any human-pasted reference URLs); NEVER fabricate a URL. "title" should be the publication/page title, not a paraphrase.
  "internalLinks": {"anchor": string, "url": string}[5+],
  "images": {"query": string, "placement": string}[2]  // "query" is a real stock-photo search term (e.g. "damp wall UK home interior"), NOT a caption or alt text -- a real photo matching it gets resolved separately after you return this JSON, so do not describe a chart, diagram, or product screenshot here (nothing downstream can produce those honestly). placement: "after-intro" | "product-tie-in".
}`;

  return `You are writing an SEO/GEO-optimized article for ${org.name} (${org.domain}), a ${org.industry} company. Brand tone: ${org.toneDescriptors.join(", ") || "professional, clear"}. Products/offerings: ${org.products.join(", ") || "n/a"}.

Target keyword: "${brief.targetKeyword}".
Secondary keywords: ${brief.secondaryKeywords.join(", ")}. Naturally work at least 3 of these into the article -- as sub-headings, in-sentence phrasing, or internal-link anchor text -- wherever they fit a real sentence. Never force one in where it reads awkwardly, and never just list them.
Target word count: approximately ${brief.wordCountTarget}.
Internal link targets available on the client site: ${brief.internalLinkTargets.join(", ") || org.domain}. You MUST include at least 3 of these as "internalLinks" -- pick the ones most topically relevant to this article. Use the URL exactly as given here; do not invent new URLs for the client site.
Content type: write this as ${contentTypeGuidance[contentType]}, while still filling every field in the schema below.
${titleInstruction}
${titleTagInstruction}
${trustedSourcesBlock}${referenceSourcesBlock}
Write the article content per the schema below. The article must be answer-first (BLUF), careful and non-fabricated, include a distinct "Pro Tip" in at least two sections, and end with a natural (not salesy) product tie-in section.

Formatting, every "content" string (sections and productTieIn): write it as 2-4 short paragraphs of 2-4 sentences each, separated by a blank line (i.e. "\n\n" between paragraphs in the JSON string value). Never return a section's content as one single unbroken paragraph, however short -- a wall of text with no breaks is a real, already-reported quality failure, not a style preference. Vary paragraph length naturally rather than making every paragraph identical.

On "sources" specifically: you have no ability to browse the web or verify that a URL actually exists and says what you think it says. Do NOT invent citations, plausible-sounding domains, or "typical" sources for this topic, even ones you're fairly confident are real -- a URL that looks right but is wrong (or doesn't exist) is worse than no citation at all. The ONLY sources you may list are the exact reference-source URLs already provided to you above, if any were provided. If none were provided, return an empty "sources" array -- that is the correct, expected output for a topic with no supplied research material, not a failure.
${schemaInstructions}`;
}

/**
 * Companion to buildArticleDraftPrompt() for Verity's risk-prognosis
 * feature (narrativeGenerator.ts's generateRiskPrognosis). Only called
 * once a property has already been deterministically classified as
 * "consistently failing" (trend.ts, SUSTAINED_RISK_STREAK_THRESHOLD) --
 * this prompt's job is narrow: turn an already-computed measured trend
 * into hedged, qualitative prose, and refuse to let the model introduce
 * any new number, diagnosis, or certainty claim. groundingCheck.ts and
 * riskOverreachGuardrail.ts both re-verify these rules were followed
 * after the fact rather than trusting the prompt alone -- see
 * narrativeGenerator.ts.
 */
export function buildRiskPrognosisPrompt(input: RiskPrognosisGenerationInput): string {
  const { addressRef, trend } = input;

  const rows = trend.points
    .map((p) => {
      const temp = Number.isFinite(p.window.avgIndoorTempC) ? `avg temp ${p.window.avgIndoorTempC}°C` : "no data this month";
      const cold = Number.isFinite(p.window.pctTimeBelow18C) ? `${p.window.pctTimeBelow18C}% of readings below 18°C` : "no data";
      const humidity = Number.isFinite(p.window.avgHumidityPct) ? `avg humidity ${p.window.avgHumidityPct}%` : "no data";
      const mould = Number.isFinite(p.window.pctTimeAboveMouldRiskHumidity)
        ? `${p.window.pctTimeAboveMouldRiskHumidity}% of readings above 70% RH`
        : "no data";
      const status = p.atRisk ? "AT RISK" : Number.isFinite(p.riskScore) ? "OK" : "NO DATA";
      return `- ${p.windowLabel}: ${temp}, ${cold}, ${humidity}, ${mould}, ${p.window.coldAndOccupiedFlagCount} cold-and-occupied welfare flag(s) -- status: ${status}`;
    })
    .join("\n");

  return `You are drafting one section of an independent Building Performance Evaluation (BS 40101) board report for a UK housing association, produced by Tricity Labs. Tricity Labs has no retrofit delivery arm and no financial interest in any resulting works.

Property reference: ${addressRef}. It has measured as "AT RISK" (cold-and-occupied welfare flags, cold-home time, and/or mould-risk humidity exceeding a fixed deterministic threshold -- not your judgment call) in ${trend.consecutiveFailingWindows} consecutive observed month(s) out of ${trend.points.length} months monitored, with a longest sustained at-risk streak of ${trend.longestFailingStreak} month(s) anywhere in that period. The measured direction across the full observed period is: ${trend.direction}.

Month-by-month measured data -- this is the ONLY factual basis you may draw on, nothing else:
${rows}

Task: write a QUALITATIVE, evidence-linked risk narrative describing likely scenarios if this measured pattern continues unaddressed. This is for a housing association board deciding where to prioritise retrofit investment. It is explicitly NOT a medical diagnosis, NOT an engineering diagnosis, and NOT a communication to the tenant.

Strict rules, all mandatory:
1. Do not state, invent, or extrapolate ANY numeric figure (temperature, percentage, date, cost, timeframe, probability) beyond what is given above. No "will drop to X°C," no "within N months," no cost estimates, no invented statistics.
2. Use hedged, likelihood-based language only ("is commonly associated with," "increases the likelihood of," "is a recognised risk factor for") -- never certainty language ("will cause," "guaranteed," "definitely," "without doubt").
3. Do not diagnose any medical condition and do not name a named disease as something this property "has" or "will cause." You may reference well-established, general public-health associations in non-diagnostic terms only (e.g. cold homes and elevated respiratory/cardiovascular risk factors, consistent with NHS/WHO cold-weather guidance; persistent damp/mould and respiratory irritation).
4. Do not name, blame, or recommend any specific contractor, product, brand, or individual (tenant, occupant, or staff member).
5. Do not recommend a specific remedial intervention or its cost -- state only that the housing association's asset management team should assess options based on this evidence.
6. Every claim must trace back to the measured pattern given above (name the specific factor, e.g. "the sustained welfare-flag count" or "the worsening cold-time share") -- do not introduce claims from outside this data.

Return ONLY valid JSON matching this shape, no prose outside the JSON:
{
  "narrative": string,                          // 2-4 short paragraphs, plain prose, following all rules above
  "likelyScenariosIfUnaddressed": string[],      // 3-5 short, qualitative, hedged bullet points
  "keyRiskFactors": string[]                     // the specific measured factors from the data above driving this assessment, referenced by name (e.g. "consecutive at-risk months", "cold-and-occupied welfare flags", "mould-risk humidity share") -- not new claims
}

For reference, a property only reaches this prompt once it has been AT RISK for at least ${SUSTAINED_RISK_STREAK_THRESHOLD} consecutive months, so you do not need to argue that the pattern is real -- only describe what continuing on this measured path plausibly means.`;
}
