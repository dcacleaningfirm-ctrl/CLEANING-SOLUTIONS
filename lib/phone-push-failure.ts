type Failure = { status?: number; expired: boolean; reason: string };

export async function trackPhonePushAttempt(
  send: () => Promise<void>,
  record: (failure: Failure) => Promise<void>,
  onRecordError: () => void,
): Promise<Failure | null> {
  try {
    await send();
    return null;
  } catch (error) {
    const raw = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    const status = typeof raw === "number" && Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : undefined;
    const expired = status === 404 || status === 410;
    const failure = {
      status,
      expired,
      reason: expired ? "Reconnect phone: open DCA Pro on this phone and turn on alerts again."
        : status ? "Push service rejected the alert (HTTP " + status + ")."
        : "Push service did not confirm acceptance of the alert.",
    };
    try { await record(failure); } catch { onRecordError(); }
    return failure;
  }
}
