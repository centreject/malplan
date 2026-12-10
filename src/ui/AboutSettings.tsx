import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { modelStatus, type ModelStatus } from "../llm/localModel";
import { useUpdate } from "./update";

/** What ships inside the app, with its license. The AI model is downloaded separately but runs here. */
const NOTICES: [name: string, license: string, use: string][] = [
  ["llama.cpp", "MIT", "AI 모델 실행"],
  ["Tauri", "MIT / Apache-2.0", "데스크톱 앱 틀"],
  ["React", "MIT", "화면"],
  ["valibot", "MIT", "데이터 검사"],
  ["Lucide", "ISC", "아이콘"],
  ["Anthropic TypeScript SDK", "Apache-2.0", "Claude API 연결 (키를 넣은 경우)"],
  ["OpenTelemetry API", "Apache-2.0", "Anthropic SDK에 포함"],
];

/** Settings page "정보": the version and the open-source notices. */
export function AboutSettings() {
  const [version, setVersion] = useState<string>();
  const { state, find, install } = useUpdate();
  const [model, setModel] = useState<ModelStatus>();

  useEffect(() => {
    if (isTauri()) {
      getVersion().then(setVersion, () => setVersion(undefined));
      modelStatus().then(setModel, () => setModel(undefined));
    }
  }, []);

  const notices: typeof NOTICES = model === undefined ? NOTICES : [[`${model.name} (${model.vendor})`, model.license, "AI 변환 모델 (받은 경우)"], ...NOTICES];

  return (
    <fieldset className="settings-section window-settings">
      <legend>malplan</legend>
      <p className="window-note">버전 {version ?? "개발판"}</p>
      <p className="window-note">단축키: Ctrl+F 검색 · / 입력창 · T 오늘로 · ←/→ 하루 앞뒤 · Ctrl+Z 방금 한 일 되돌리기</p>
      {version !== undefined && (
        <div className="storage-actions">
          {state.phase === "available" ? (
            <button type="button" className="text-button bordered" onClick={() => void install(state.update)}>
              {state.update.version}으로 업데이트
            </button>
          ) : (
            <button type="button" className="text-button bordered" disabled={state.phase === "checking" || state.phase === "installing"} onClick={() => void find()}>
              업데이트 확인
            </button>
          )}
          <span className="window-note" role="status">
            {state.phase === "checking" ? "확인 중…" : state.phase === "latest" ? "최신 버전입니다." : state.phase === "installing" ? `설치 중${state.percent === undefined ? "…" : ` ${state.percent}%`}` : state.phase === "failed" ? state.message : ""}
          </span>
        </div>
      )}
      <table className="about-notices">
        <caption>함께 쓰는 오픈소스</caption>
        <thead>
          <tr>
            <th scope="col">이름</th>
            <th scope="col">라이선스</th>
            <th scope="col">쓰는 곳</th>
          </tr>
        </thead>
        <tbody>
          {notices.map(([name, license, use]) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{license}</td>
              <td>{use}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="window-note">공휴일 정보: 한국천문연구원 특일 정보 (공공데이터포털, 키를 넣은 경우)</p>
    </fieldset>
  );
}
