// What the confirm screen says when the AI could not tidy every sentence. Kept apart from the screen so it is tested.
import type { LocalStatus } from "./localServer";
import { connectionErrorText } from "./providers";

/** Thrown for a sentence whose AI reply is not the JSON asked for. */
export const UNREADABLE_REPLY = "unreadable reply";

/**
 * The note for one request's per-sentence results, or undefined when every sentence came through. When only some
 * failed it says how many, instead of calling the whole request a failure. `localStatus`: the local server's, when
 * the local model was asked.
 */
export function aiFailureNote(results: readonly PromiseSettledResult<unknown>[], provider: string, localStatus: LocalStatus | undefined): string | undefined {
  const failures = results.flatMap((result) => (result.status === "rejected" ? [result.reason instanceof Error ? result.reason : String(result.reason)] : []));
  const first = failures[0];

  if (first === undefined) {
    return undefined;
  }

  const why = first instanceof Error && first.message === UNREADABLE_REPLY
    ? "AI 답을 읽지 못해 규칙 기반으로만 정리했습니다."
    : provider !== "local"
    ? `AI 정리 실패: ${connectionErrorText(first)} 규칙 기반 결과를 확인하세요.`
    : localStatus === "no-model"
      ? "로컬 AI 모델이 없어 규칙 기반으로만 정리했습니다. 마이페이지 → AI 변환에서 받을 수 있습니다."
      : localStatus === "error"
        ? "로컬 AI 서버를 켜지 못해 규칙 기반으로만 정리했습니다. 마이페이지 → AI 변환에서 상태를 확인하세요."
        : "로컬 AI 모델이 아직 준비되지 않아 규칙 기반으로만 정리했습니다.";

  return failures.length < results.length ? `${results.length}개 중 ${failures.length}개만 해당 · ${why}` : why;
}

const RULE_EDIT_HINT = "규칙으로 읽는 요청은 됩니다. 예: 3시로 바꿔, 하루 미뤄, 장소는 강남역으로";

/** What "말로 고치기" says when its AI fallback fails: names the provider error or local server state, not a blanket link error. */
export function commandFailureNote(error: Error | string, provider: string, localStatus: LocalStatus | undefined): string {
  if (provider !== "local") {
    return `${connectionErrorText(error)} ${RULE_EDIT_HINT}`;
  }

  if (localStatus === "no-model") {
    return `로컬 AI 모델이 없습니다. 마이페이지 → AI 변환에서 받을 수 있습니다. ${RULE_EDIT_HINT}`;
  }

  if (localStatus === "error") {
    return `로컬 AI 서버를 켜지 못했습니다. 마이페이지 → AI 변환에서 상태를 확인하세요. ${RULE_EDIT_HINT}`;
  }

  return `로컬 AI 모델이 아직 준비되지 않았습니다. ${RULE_EDIT_HINT}`;
}
