/** A problem the caller can fix. The message is safe to show. */
export class RequestError extends Error {
  readonly status: 400 | 404 | 409

  constructor(status: 400 | 404 | 409, message: string) {
    super(message)
    this.status = status
  }
}

export const notFound = (what: string) => new RequestError(404, `No ${what} with that ID`)
