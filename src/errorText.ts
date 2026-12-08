/** A thrown value as text: an Error's message, or the value itself (Tauri commands reject with strings). */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
