/**
 * Curated pool of real, verifiable UK property-compliance citation sources.
 *
 * Why this exists: QA requires at least one named external source with a
 * valid URL (src/pipeline/qa.ts's "Named external sources (>=1, real)"
 * check). The article prompt deliberately FORBIDS the LLM from inventing
 * source URLs ("ONLY the reference-source URLs already given to you") —
 * a correct safety rail against fabricated citations. For
 * human-reviewed articles the operator pastes references into the brief
 * (ContentBrief.referenceSources). For AUTONOMOUS runs no human is
 * there to provide them, so without this pool every autonomous article
 * would fail QA on sources = 0.
 *
 * The pool is a short, hand-maintained list of genuinely authoritative
 * UK publishers for the compliance topics the Directory covers. Every
 * URL has been checked to resolve (as of the date in the LAST_VERIFIED
 * constant below); any that break should be removed on sight. Nothing
 * here is behind a paywall. Government pages dominate because they're
 * the actual regulatory source; standards bodies (BSI) and arm's-length
 * regulators (HSE, Housing Ombudsman) make up the rest.
 *
 * To add a new source: append to SOURCE_POOL with real title + URL +
 * one or more lowercase topic tags. To refresh the keyword routing:
 * extend TOPIC_SYNONYMS to map more phrases to canonical topic tags.
 */

export const LAST_VERIFIED = "2026-12-21";

export interface TrustedSource {
  title: string;
  url: string;
  /** Lowercase canonical topic tags this source is relevant to. Matched against the article keyword by pickTrustedSources(). */
  topics: string[];
}

const SOURCE_POOL: TrustedSource[] = [
  // --- Retrofit / PAS 2035 / low-carbon ---
  { title: "PAS 2035:2023 — Retrofitting dwellings for improved energy efficiency", url: "https://knowledge.bsigroup.com/products/retrofitting-dwellings-for-improved-energy-efficiency-specification-and-guidance", topics: ["retrofit", "pas-2035", "energy"] },
  { title: "Social Housing Decarbonisation Fund — gov.uk", url: "https://www.gov.uk/government/collections/social-housing-decarbonisation-fund", topics: ["retrofit", "funding", "shdf", "renewables", "decarbonisation"] },
  { title: "Great British Insulation Scheme — Ofgem", url: "https://www.ofgem.gov.uk/environmental-and-social-schemes/great-british-insulation-scheme-gbis", topics: ["retrofit", "insulation", "energy"] },
  { title: "TrustMark — Government Endorsed Quality Scheme", url: "https://www.trustmark.org.uk/", topics: ["retrofit", "pas-2035", "contractors"] },
  { title: "Boiler Upgrade Scheme — gov.uk", url: "https://www.gov.uk/apply-boiler-upgrade-scheme", topics: ["renewables", "heat-pumps", "gas-and-heating", "funding"] },
  // --- Damp, mould, Awaab's Law ---
  { title: "Awaab's Law — gov.uk draft guidance", url: "https://www.gov.uk/government/publications/awaabs-law-draft-guidance", topics: ["damp-and-mould", "awaabs-law", "property-maintenance"] },
  { title: "HHSRS — Housing Health and Safety Rating System guidance", url: "https://www.gov.uk/government/publications/hhsrs-operating-guidance-housing-act-2004-guidance-about-inspections-and-assessment-of-hazards-given-under-section-9", topics: ["damp-and-mould", "property-maintenance", "environmental-health-and-safety", "hhsrs"] },
  // --- Fire safety ---
  { title: "Fire Safety Act 2021 — legislation.gov.uk", url: "https://www.legislation.gov.uk/ukpga/2021/24/contents", topics: ["fire-safety"] },
  { title: "Fire Safety (England) Regulations 2022 — gov.uk", url: "https://www.gov.uk/government/publications/fire-safety-england-regulations-2022", topics: ["fire-safety"] },
  // --- Building safety / cladding ---
  { title: "Building Safety Act 2022 — legislation.gov.uk", url: "https://www.legislation.gov.uk/ukpga/2022/30/contents", topics: ["building-surveys", "cladding", "higher-risk"] },
  { title: "Cladding Safety Scheme — Homes England", url: "https://www.gov.uk/guidance/cladding-safety-scheme", topics: ["building-surveys", "cladding", "funding"] },
  { title: "PAS 9980:2022 — Fire risk appraisal and assessment of external wall construction", url: "https://knowledge.bsigroup.com/products/fire-risk-appraisal-and-assessment-of-external-wall-construction-and-cladding-of-existing-blocks-of-flats-code-of-practice", topics: ["building-surveys", "cladding", "fire-safety"] },
  // --- Gas and heating ---
  { title: "Gas Safety (Installation and Use) Regulations 1998 — HSE", url: "https://www.hse.gov.uk/pubns/books/l56.htm", topics: ["gas-and-heating"] },
  // --- Electrical ---
  { title: "Electrical safety standards in the private rented sector — gov.uk", url: "https://www.gov.uk/government/publications/electrical-safety-standards-in-the-private-rented-sector-guidance-for-landlords-tenants-and-local-authorities", topics: ["electrical"] },
  // --- Energy / EPC ---
  { title: "Domestic private rented property: minimum energy efficiency standard — gov.uk", url: "https://www.gov.uk/guidance/domestic-private-rented-property-minimum-energy-efficiency-standard-landlord-guidance", topics: ["energy-and-epc", "epc", "mees"] },
  // --- Asbestos ---
  { title: "Control of Asbestos Regulations 2012 — HSE", url: "https://www.hse.gov.uk/asbestos/regulations.htm", topics: ["asbestos"] },
  // --- Legionella / water hygiene ---
  { title: "Legionnaires' disease: the control of legionella bacteria in water systems (L8) — HSE", url: "https://www.hse.gov.uk/pubns/books/l8.htm", topics: ["water-hygiene", "legionella"] },
  // --- Lifts / LOLER ---
  { title: "LOLER — Lifting Operations and Lifting Equipment Regulations — HSE", url: "https://www.hse.gov.uk/work-equipment-machinery/loler.htm", topics: ["lift-and-equipment-safety", "loler"] },
  // --- Cross-cutting ---
  { title: "The Regulator of Social Housing — gov.uk", url: "https://www.gov.uk/government/organisations/regulator-of-social-housing", topics: ["compliance-consultancy", "social-housing"] },
  { title: "Housing Ombudsman Service", url: "https://www.housing-ombudsman.org.uk/", topics: ["property-maintenance", "damp-and-mould", "compliance-consultancy"] },
  { title: "Decent Homes Standard — gov.uk guidance", url: "https://www.gov.uk/government/publications/a-decent-home-definition-and-guidance", topics: ["property-maintenance", "compliance-consultancy"] },
];

/** Keyword phrases a human might use → canonical topic tags above. Lowercase. */
const TOPIC_SYNONYMS: Record<string, string[]> = {
  retrofit: ["retrofit", "pas-2035"],
  "pas 2035": ["retrofit", "pas-2035"],
  "pas 2030": ["retrofit", "pas-2035"],
  insulation: ["retrofit", "insulation"],
  "social housing decarbonisation": ["shdf", "retrofit", "decarbonisation"],
  shdf: ["shdf", "retrofit", "funding"],
  "awaab's law": ["awaabs-law", "damp-and-mould"],
  awaabs: ["awaabs-law", "damp-and-mould"],
  damp: ["damp-and-mould"],
  mould: ["damp-and-mould"],
  cladding: ["cladding", "building-surveys"],
  "building safety": ["building-surveys", "higher-risk"],
  fire: ["fire-safety"],
  "fire safety": ["fire-safety"],
  gas: ["gas-and-heating"],
  boiler: ["gas-and-heating", "heat-pumps"],
  "heat pump": ["heat-pumps", "renewables"],
  electrical: ["electrical"],
  eicr: ["electrical"],
  epc: ["energy-and-epc", "epc"],
  mees: ["energy-and-epc", "mees"],
  "energy efficiency": ["energy-and-epc", "energy"],
  asbestos: ["asbestos"],
  legionella: ["water-hygiene", "legionella"],
  water: ["water-hygiene"],
  lift: ["lift-and-equipment-safety", "loler"],
  loler: ["lift-and-equipment-safety", "loler"],
  compliance: ["compliance-consultancy"],
  solar: ["renewables"],
  renewable: ["renewables"],
  "low carbon": ["renewables", "decarbonisation"],
  ventilation: ["environmental-health-and-safety"],
  radon: ["environmental-health-and-safety"],
};

/**
 * Pick trusted sources relevant to a keyword.
 *
 * Matching: lowercased keyword scanned for any TOPIC_SYNONYMS key; the
 * matched topic tags determine which sources to return. Cross-cutting
 * sources (Regulator of Social Housing, Housing Ombudsman, Decent Homes)
 * are always included as a safety net so a keyword no synonym covers
 * still gets at least a few general UK property-compliance citations.
 *
 * Capped at `max` so the prompt stays manageable — the LLM only needs
 * 2–3 to satisfy QA; everything else is choice.
 */
export function pickTrustedSources(keyword: string, max = 10): TrustedSource[] {
  const kw = keyword.toLowerCase();
  const topics = new Set<string>();
  for (const [phrase, tags] of Object.entries(TOPIC_SYNONYMS)) {
    if (kw.includes(phrase)) tags.forEach((t) => topics.add(t));
  }

  const matched = SOURCE_POOL.filter((s) => s.topics.some((t) => topics.has(t)));

  // Safety net: always include cross-cutting sources so a keyword with no
  // synonym match still gets at least a few general UK sources.
  const crossCutting = SOURCE_POOL.filter((s) => s.topics.includes("compliance-consultancy"));
  const combined: TrustedSource[] = [];
  const seen = new Set<string>();
  for (const s of [...matched, ...crossCutting]) {
    if (!seen.has(s.url)) {
      combined.push(s);
      seen.add(s.url);
    }
  }
  return combined.slice(0, max);
}
