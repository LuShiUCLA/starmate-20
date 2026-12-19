// Client feature flags and map tile configuration.
// GOOGLE_CALENDAR_LINK controls whether the "Add to Google Calendar" template link is shown.
// Keeping it behind this flag lets it be switched off without touching any other code.
export const GOOGLE_CALENDAR_LINK = true;

// OpenStreetMap tile server and required visible attribution (Section F11 / OSM Tile Usage Policy).
export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION_TEXT = '© OpenStreetMap contributors';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
