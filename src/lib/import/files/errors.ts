/** A problem the person can act on. The message is shown to them as written. */
export class FileReadError extends Error {
  constructor(message: string, readonly code: "unsupported" | "locked" | "empty" | "too-large" | "unreadable" = "unreadable") {
    super(message);
    this.name = "FileReadError";
  }
}
