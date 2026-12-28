const MIN_LENGTH = 32

/** Compares without giving away, through timing, how much of a guess was right. */
export async function matchesSecret(guess: string, secret: string | undefined): Promise<boolean> {
  // A short secret could be guessed, so refuse to run with one.
  if (!secret || secret.length < MIN_LENGTH) {
    throw new Error(`Secrets must be set and at least ${MIN_LENGTH} characters long`)
  }
  const digest = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  const [a, b] = await Promise.all([digest(guess), digest(secret)])
  return crypto.subtle.timingSafeEqual(a, b)
}
