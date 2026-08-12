/**
 * Single source of truth for the required company/trademark notice.
 * Defined once, imported everywhere it needs to appear (article
 * markdown, the live site footer, the QA gate that enforces it) so it
 * can never drift between those three places.
 */
export const COMPANY_LEGAL_NOTICE =
  "CryptoTricity® Ltd t/a Tricity Labs®. Registered in Companies House, NI738544. Registered Office: Ratheen Avenue, Cookstown, BT80 8HL.";
