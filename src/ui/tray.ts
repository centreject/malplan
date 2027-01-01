// The tray menu's 일정 추가 and 일정 알림 받기. Rust owns the menu (lib.rs); what they do, and whether the check is on, is here.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";
import { focusInput } from "./appSettings";

export function useTray(reminders: boolean, onToggleReminders: () => void): void {
  const toggle = useRef(onToggleReminders);

  useEffect(() => {
    toggle.current = onToggleReminders;
  });

  useEffect(() => {
    if (!isTauri()) {
      return;
    }

    // Rust has shown the window by the time "tray-add" comes.
    const listeners = [listen("tray-add", focusInput), listen("tray-reminders", () => toggle.current())];

    return () => {
      for (const listener of listeners) {
        void listener.then((stop) => stop());
      }
    };
  }, []);

  useEffect(() => {
    if (isTauri()) {
      void invoke("set_tray_reminders", { enabled: reminders });
    }
  }, [reminders]);
}
