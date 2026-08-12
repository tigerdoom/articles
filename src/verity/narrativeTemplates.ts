import { PortfolioInsights, PropertyInsights, RetrofitProjectInsights, WindowInsights } from "./types";

/**
 * Deterministic, template-driven rendering — no LLM call in this file.
 * Every number interpolated below comes directly from a WindowInsights /
 * PortfolioInsights / RetrofitProjectInsights object, which is what lets
 * groundingCheck.ts verify the output afterward. If you add an optional
 * LLM "polish pass" later (see README), run it AFTER this render and
 * AFTER the grounding check, on prose only — never let it touch numbers.
 */

function fmtWindow(w: WindowInsights): string {
  return [
    `- Observed for ${w.daysObserved} days (${w.windowLabel}).`,
    `- Average indoor temperature: ${w.avgIndoorTempC}°C.`,
    `- Time below the WHO 18°C cold-home threshold: ${w.pctTimeBelow18C}% of readings.`,
    `- Average relative humidity: ${w.avgHumidityPct}%.`,
    `- Time above the 70% mould-risk humidity threshold: ${w.pctTimeAboveMouldRiskHumidity}% of readings.`,
    `- Occasions of cold (below 18°C) while occupied — a direct welfare signal: ${w.coldAndOccupiedFlagCount}.`,
    w.totalEnergyKwh !== null ? `- Total metered energy consumption: ${w.totalEnergyKwh} kWh.` : `- Energy data: not available for this window.`,
  ].join("\n");
}

export function renderBoardReport(insights: PortfolioInsights): { title: string; body: string } {
  const title = `Portfolio Performance Evidence Report — ${insights.portfolioName}`;
  const propertyRows = insights.perProperty
    .map(
      (p) =>
        `| ${p.propertyId} | ${p.window.avgIndoorTempC}°C | ${p.window.pctTimeBelow18C}% | ${p.window.avgHumidityPct}% | ${p.window.pctTimeAboveMouldRiskHumidity}% | ${p.window.coldAndOccupiedFlagCount} |`
    )
    .join("\n");

  const atRisk = insights.atRiskPropertyIds.length
    ? insights.atRiskPropertyIds.map((id) => `- ${id}`).join("\n")
    : "No properties met the risk-ranking threshold in this window.";

  const body = `# ${title}

**Reporting window:** ${insights.window.start.slice(0, 10)} to ${insights.window.end.slice(0, 10)}
**Properties observed:** ${insights.propertiesObserved}

## Independence & methodology statement

This report is produced by Tricity Labs as an independent Building Performance Evaluation (BS 40101) technical partner. Tricity Labs has no retrofit delivery arm, no supply relationship with any contractor referenced in this or related reports, and no financial interest in any resulting works. All figures below are measured directly from connected property sensors, not modelled from EPC data.

## Executive summary

Across ${insights.propertiesObserved} properties observed over the reporting window, ${insights.atRiskCount} were flagged for prioritised investigation based on measured cold-home time, mould-risk humidity exposure, and welfare signals (cold conditions coinciding with occupancy). Full per-property detail is below.

## Per-property measured performance

| Property | Avg. Temp | % Time <18°C | Avg. Humidity | % Time >70% RH | Cold+Occupied Flags |
| --- | --- | --- | --- | --- | --- |
${propertyRows}

## Prioritised for investigation (ranked by measured risk)

${atRisk}

This ranking is derived solely from the measured indicators in the table above (cold-and-occupied welfare flags weighted highest, followed by cold-home time share and mould-risk humidity time share). It reflects measured conditions only and does not constitute a diagnosis of cause or a recommendation of any specific remedial contractor or intervention — that determination remains with the housing association's asset management team, informed by this evidence.

## Data provenance

Continuous, timestamped, independent measurement. Suitable for funder submissions, board papers, and RSH regulatory inspection, per BS 40101.
`;

  return { title, body };
}

export function renderFundingSubmission(insights: PortfolioInsights): { title: string; body: string } {
  const title = `Warm Homes: Social Housing Fund — Evidence Submission (${insights.portfolioName})`;
  const atRiskCount = insights.atRiskCount;
  const avgColdShare = insights.avgColdSharePct;
  const totalWelfareFlags = insights.totalWelfareFlags;

  const body = `# ${title}

**[DRAFT — insert this housing association's specific programme reference, bid round, and funding amount requested before submission. This template does not fabricate funder-specific criteria text; verify current Warm Homes: SHF guidance directly with DESNZ before relying on any framing below.]**

## Baseline measured need

Independent, continuous monitoring across ${insights.propertiesObserved} properties in this portfolio over the window ${insights.window.start.slice(0, 10)} to ${insights.window.end.slice(0, 10)} shows an average of ${avgColdShare}% of readings below the WHO 18°C cold-home threshold, with ${totalWelfareFlags} recorded occasions of cold conditions coinciding with occupancy (a direct fuel-poverty welfare signal) across the portfolio. ${atRiskCount} properties were identified as priority candidates for retrofit investment based on this measured evidence, not modelled EPC estimates.

## Why this evidence base matters for this submission

Funding decisions supported by continuous, independently measured data — rather than annual inspection snapshots or EPC modelling — provide a stronger evidential basis for prioritisation and, post-award, for verifying that funded works produced a measurable improvement (see Verified Case Study documentation for property-level pre/post evidence once works are complete).

## Monitoring and verification commitment

Tricity Labs, as an independent BS 40101 technical partner with no retrofit delivery interest, will continue measuring the properties in this submission through and after any funded intervention, producing pre/post comparison evidence suitable for grant-conditions reporting.
`;

  return { title, body };
}

export function renderTenantComms(insights: PropertyInsights, addressRef: string): { title: string; body: string } {
  const title = `Your Home, Measured — ${addressRef}`;
  const w = insights.window;
  const body = `# ${title}

Hello,

As part of your housing association's work with Tricity Labs, sensors already in your home have been quietly keeping track of temperature and humidity, so problems can be spotted early — before they turn into a bigger issue.

## What we found

Over the last ${w.daysObserved} days:

- Your home's average indoor temperature was ${w.avgIndoorTempC}°C.
- It was below 18°C (the recommended minimum for a healthy home) for around ${w.pctTimeBelow18C}% of the time we measured.
- Average humidity was ${w.avgHumidityPct}%, and was above the level linked to damp/mould risk for about ${w.pctTimeAboveMouldRiskHumidity}% of the time.

## What this means for you

This is simply what was measured — not a judgement, and not something you need to act on alone. If these numbers suggest your home is colder or damper than it should be, your housing association will use this evidence to help prioritise support, which may include a visit, advice, or investment in improvements.

## You don't need to do anything

There's nothing you need to set up or check yourself. If a prepayment meter ever runs low, the Lifeline mechanism is designed to notify your housing association before any disconnection happens.

If you have questions, please contact your housing association directly.
`;
  return { title, body };
}

export function renderVerifiedCaseStudy(insights: RetrofitProjectInsights, addressRef: string): { title: string; body: string } {
  const title = `Verified Retrofit Outcomes — ${addressRef}`;
  const d = insights.deltas;
  const tempDirection = d.avgIndoorTempDeltaC >= 0 ? "increased" : "decreased";
  const humidityDirection = d.avgHumidityDeltaPct >= 0 ? "increased" : "decreased";

  const body = `# ${title}

## Project summary (as described by the delivering contractor)

${insights.contractorName} describes the completed work as: "${insights.interventionSummary}"

*The intervention description above is the contractor's own account of the work delivered. Tricity Labs did not design, deliver, or oversee the retrofit, and takes no position on workmanship, cost, or contractor selection — Tricity Labs' role is limited to independent measurement, before and after.*

## Independent measurement statement

Tricity Labs is an independent Building Performance Evaluation (BS 40101) technical partner with no retrofit delivery arm and no financial interest in this or any project's outcome. The figures below are measured directly from connected property sensors.

## Pre-intervention baseline

${fmtWindow(insights.pre)}

## Post-intervention measured outcomes

${fmtWindow(insights.post)}

## Measured change

- Average indoor temperature ${tempDirection} by ${Math.abs(d.avgIndoorTempDeltaC)}°C.
- Time below the 18°C cold-home threshold changed by ${d.pctTimeBelow18CDeltaPts} percentage points.
- Average relative humidity ${humidityDirection} by ${Math.abs(d.avgHumidityDeltaPct)} percentage points.
${d.energyDeltaPct !== null ? `- Metered energy consumption changed by ${d.energyDeltaPct}%.` : "- Energy data was not available for both windows."}
- Cold-and-occupied welfare flag occasions changed by ${d.coldAndOccupiedFlagDelta}.

## What this evidence shows — and does not show

This evidence confirms measured pre/post conditions at this specific property only. It is not a general endorsement of ${insights.contractorName}'s work at other properties, a comparison against other contractors, or a statement about cost-effectiveness. Readers should treat it as one independently verified data point, to be considered alongside the contractor's own references and any other due diligence.

## Methodology

Continuous indoor temperature, humidity, and (where available) energy measurement, before and after the intervention, per BS 40101 independent Building Performance Evaluation practice.
`;
  return { title, body };
}
