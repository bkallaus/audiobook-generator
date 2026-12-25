export function loadSetting<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): T {
    try {
        const raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        const value: unknown = JSON.parse(raw);
        return isValid(value) ? value : fallback;
    } catch {
        return fallback;
    }
}

export function saveSetting(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        return;
    }
}
