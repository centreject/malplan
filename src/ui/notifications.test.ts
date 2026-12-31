import { expect, it } from "vitest";
import { loadNotificationSettings } from "./notifications";

// Tests have no window, so nothing is stored: what someone who never opened the setting gets.
it("reminders are on, 10 minutes ahead, until the user turns them off", () => {
  expect(loadNotificationSettings()).toEqual({ enabled: true, lead: 10 });
});
