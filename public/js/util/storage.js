// Namespaced localStorage helper. All persisted client-side settings go
// through here so keys stay consistent ("mint.*") and parsing failures fall
// back to the provided default instead of breaking the app.
const PREFIX = "mint.";

export const loadJSON = (key, fallback) => {
    try {
        const raw = localStorage.getItem(PREFIX + key);
        return raw == null ? fallback : JSON.parse(raw);
    } catch {
        return fallback;
    }
};

export const saveJSON = (key, value) => {
    try {
        localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
        // Storage full/unavailable — persistence is best-effort.
    }
};