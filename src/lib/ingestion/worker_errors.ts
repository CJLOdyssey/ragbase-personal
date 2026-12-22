/** Returns a short diagnostic label for worker logs without echoing upstream text. */
export function sanitizeWorkerError(error: unknown): string {
  if (error instanceof Error) {
    return error.name.slice(0, 64);
  }
  return 'UnknownError';
}
