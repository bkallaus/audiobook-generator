export function estimateRemaining(processed: number, total: number, elapsedSeconds: number): string | null {
    if (elapsedSeconds <= 5 || processed <= 0 || processed >= total) {
        return null;
    }

    const remainingSeconds = (total - processed) / (processed / elapsedSeconds);

    if (remainingSeconds >= 60) {
        const minutes = Math.ceil(remainingSeconds / 60);
        return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining`;
    }

    const seconds = Math.ceil(remainingSeconds);
    return `${seconds} ${seconds === 1 ? 'second' : 'seconds'} remaining`;
}
