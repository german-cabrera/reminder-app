/** The same button on the same ping always makes the same event ID. */
export async function answerId(ping: string, type: string): Promise<string> {
  const input = new TextEncoder().encode(`${ping}|${type}`)
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, 16)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return [8, 12, 16, 20, 32].map((end, i) => hex.slice([0, 8, 12, 16, 20][i], end)).join('-')
}
