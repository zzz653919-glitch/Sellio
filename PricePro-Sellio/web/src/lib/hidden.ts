/**
 * Sections hidden from the site for now. Nothing is deleted: the pages, data and server stay as they are.
 * To bring a section back, set it to false here (or remove the line) and deploy.
 */
export const HIDDEN = {
  /** Market Intelligence — "Bozor tahlili" (/intelligence) */
  intelligence: true,
  /** Demand Forecast — "Talab prognozi" (/forecast) */
  forecast: true,
};

/** Whether a page path belongs to a hidden section. */
export const isHiddenPath = (to: string) => (HIDDEN.intelligence && to.startsWith("/intelligence")) || (HIDDEN.forecast && to.startsWith("/forecast"));
