# Changelog

## 0.2.40 (2027-01-01)

- No white window at start. The window came up white for half a second or more at every start. Now it opens once its content is there, in the colour of the chosen theme. That is about half a second later than before, or a few seconds on a PC that is out of memory.
- The window opens at its saved place and size. Before, it came up at the default place and then jumped.

## 0.2.39 (2027-01-01)

- The tray menu has 일정 추가, which opens the window with the cursor in the input, and 일정 알림 받기, which switches reminders on and off.
- Parser, dates that were read wrong without a word: "3일 안에 제출" (the 3rd of next month), "20일에서 22일까지", "내일부터 일주일" and "10월 20일 2박 3일" (one day), "10월 20일부터 5일 휴가" (until November 5), and "이번 주 월요일" written later in the week (next week's).
- Parser, newly read: deadlines ("이번 달까지", "12월까지 제출", "연말까지"). "3시에서 5시로" is 5시. "다음 주 월, 수 수업" and "내일이나 모레" are marked "날짜 확인".
- Words that belong to the time no longer stay in the title: "낮 12시 치과" is "치과", "3시쯤에 전화" is "전화". "쉬는 날 등산" keeps its "날".
- 말로 고치기: "7시로 미뤄" on an evening item is 19:00, not 07:00; "끝나는 시간 30분 늦춰" moves only the end; "장소는 그대로 하고 3시로" leaves the place alone. It also reads "2시간으로 늘려", "시간 미정으로", "장소는 강남역", "회사 분류로" and "알림 30분 전으로", and says so when nothing would change.
- ICS: an item on "매달 말일" falls on the last day of every month in other calendars too; before, they left out the months without that day. Importing reads the last day, "first Monday" as Outlook writes it, and repeating to-dos.
- Search ignores spaces ("정기검진" finds "정기 검진") and takes several words ("치과 강남").
- A monthly repeat on the last day is shown as "매월 말일", not "매월 31일".
- MCP: a sentence with two items is saved as two, as in the app.
- Faster with many items: completing one no longer compares the whole board, and coming back to the window rebuilds nothing when nothing changed. A refresh shows the sync folder first and Google Drive after it, so an item added through MCP is there at once.

## 0.2.38 (2026-12-31)

- Reminders are on from the start. They were off until someone opened the setting, and nothing said so. Anyone who never touched the setting gets reminders after this update; one that was turned off stays off (마이페이지 → 알림).
- hono, a dependency of the MCP SDK, is updated past its known advisory. It is not part of the installed app.

## 0.2.37 (2026-12-25)

- Reminders missed while the app was off or the PC slept come once it is back: for a set time until it starts, for 아침, 점심, 저녁 and 밤 while they last. After a start they wait for the first Google Drive round, so an item moved or finished on another PC does not ring.
- 노동절 (from 2026-05-01) and 제헌절 are public holidays, with their substitute days.
- A completed task stays completed when its date is changed in the edit screen or through MCP. A repeating task moved to other weekdays as a whole no longer shows every past week as 밀린 할 일.
- The week pane shows only whole items on a full day and always says how many are left; before, the last one was cut and the "+n" below it hidden. A holiday's name there is no longer cut in half.
- Parser, dates that were read wrong without a word: "다음 달 셋째 주말", "낼 3시", "28~30일", "다음주 월~수", and where a repeat starts or ends ("내일부터 매일", "3월까지 매주 월요일", "3일 동안 매일").
- Parser, newly read: "매달 말일", "매주 평일", "주말마다", "월수금", "수요일 빼고 매일", "2주에 한 번", "이틀마다", "분기마다", "매년 추석", "다음주 수목", "새해 첫날", "D-3", "12. 28.(월)", "내일부터는", "자정 10분 전". "평일 저녁", "내년 초", "3월에" and "주 3회" are marked "날짜 확인".
- 말로 고치기 moves by minutes, hours and months ("1시간 미뤄", "한 달 미뤄") and changes the end time ("끝나는 시간 5시로"). "25일로 미뤄" is the 25th, not 25 days later. The note is called 비고 everywhere, and "비고 지워" is read.
- A repeat's label says when it starts if that is later, and the year of an end in another year.
- Importing a calendar file says what it could not bring in (extra dates, repeats several days long) and leaves out cancelled to-dos.
- The MCP tools pass on what the parser guessed ("추정: 날짜 확인"), and move by hours too.
- Gemini starts with 3.5 Flash-Lite: 2.5 is closed to anyone who has not used it before. A model already chosen stays.
- Security: rustls, rustls-webpki, webpki-roots, serde_json, url, tokio and cookie updated to versions without their known advisories.

## 0.2.36 (2026-12-16)

- Keyboard: Tab moves from a crowded day in the month view into its full list, item by item; before, the list closed and the focus was lost. Escape in the list closes it and goes back to the day.

## 0.2.35 (2026-12-16)

- AI titles no longer repeat the place: "목요일 점심 회사에서 피자 약속" is "피자 약속" at 회사. The place stays in the title where it says where something comes from or starts ("회사에서 온 전화", "서울에서 부산까지 이동").
- A note that only shares a word with a one-word title ("등산" / "등산화 챙기기") is kept.
- The right-click menu on an item in a crowded day's full list leaves the list open.
- The full list near the window's bottom no longer gives the window a scrollbar, and opens to the side where it fits at larger text sizes too.

## 0.2.34 (2026-12-16)

- The full list of a crowded day has no scrollbars any more (0.2.33 gave every one of them two), and opens upward when it does not fit below. Moving the pointer slightly off it no longer closes it. Escape closes a list opened by keyboard, Enter or Space opens it again.
- Sync: what one PC compacted away no longer comes back from another PC's older snapshot, and an item is not lost when two PCs replace Drive's snapshot at the same moment. A PC with a fast clock no longer makes the others compact and upload again and again.
- Merging folders keeps a renamed starter category; before, it lost its colour and order and disappeared.
- MCP: a finished call's lock can no longer come back and hold up the next calls.
- An item restored from a backup or an .ics file no longer picks up fields and done marks left from before it was deleted. An edit made while the board loads is not overwritten.
- Dates with an impossible year are refused before saving.
- Parser: "매주 월요일 수, 금", "매주 월요일에", "매주 월요일마다" and "매주 월요일 3시가 아니라 4시" are read. "30분 뒤" after a clock time or on another day is not counted from now. A range ending on a day that does not exist ("2월 20일~29일") is marked "날짜 확인". "세일 후" and "이달 후" are no dates. "저녁에" leaves the title.
- 말로 고치기: clearing the place or the note leaves the other one alone.
- The morning "밀린 할 일" summary leaves out tasks whose reminder is off.
- A shortcut taken by another program goes back to the previous one even if the settings window is closed meanwhile. Restarting the local AI no longer stops the new server.
- Narrow and short windows: the category filter and the month, year and week pickers stay inside the window, and the sentence input stays above an open list.
- A development build keeps its Google sign-in and API keys apart from the installed app's.

## 0.2.33 (2026-12-15)

- Sync: a damaged snapshot is never uploaded to Drive or written over a good one, and two PCs updating the snapshot at once merge it. A file missing on Drive is uploaded again. Compaction counts devices whose log is already pruned. The app and the MCP server no longer share a temp file name, and MCP servers on one PC take turns more safely.
- Deleting every category keeps them deleted; the starter categories are only put into a folder that never had any.
- Parser: ranges ending past midnight ("22시~2시", "오후 11시~1시", "밤 10시~6시") end in the morning. "지난주 월요일부터 금요일까지" ends last week. A year before a range or an end date ("2027년 1월 3일~5일", "내년 3월 31일까지 매주 월요일"), lunar ranges ("음력 3월 5일~7일"), "지난 15일", "세시경" and "금요일 3시가 아니라 4시" are read. A date or time after one that cannot be real ("13/40 문서 10/15 제출") is found.
- Parser: "매일매일", "매일마다" and "매일같이" are daily, with the whole word taken out of the title; "매일우유" is no repeat. "매주 월요일 일 정리" is Mondays, titled "일 정리"; "매주 월요일 수 금" is still three days.
- 말로 고치기: changing one time slot to another works, and a change of year shows the year.
- Repeating items: deleting or editing "이후 전부" from the first occurrence leaves no empty series behind. A repeat with no occurrence left is listed as ended.
- The edit button in the recurring list opens the edit screen directly. The update notice and the 정보 page share one state, so an update is never installed twice.
- Backups with impossible dates or times are refused, and items whose category is missing go to 미분류. An .ics file with nothing to import says why lines were skipped.
- Screens: hidden finished tasks no longer take up rows or "+n"; clicking the open tab keeps its filter; the year and month buttons switch the picker instead of closing it; pop-ups and category settings fit narrow windows; naming a new category no longer loses focus.
- The global shortcut no longer reports a conflict with itself after a reload, and a conflicting one can be retried.
- Settings keep showing a saved Claude model that is no longer offered.

## 0.2.32 (2026-12-11)

0.2.31 was built but not published; this release includes it.

- Reminders: an item that arrives with the 5-minute tray refresh, or is added on this PC, after its lead time still reminds before it starts. A check that crosses midnight late (23:59, then 0:01) no longer skips reminders at 0:00 or just before. Starting the app or switching folders does not replay reminders that already passed.
- Parser: "0시 N분 전" in a repeat is the day before ("매주 금요일 0시 5분 전" is every Thursday at 23:55); a repeat that no rule can shift that way is marked "날짜 확인". 밤 12시 and "0시 N분 전" in a date range shift the range too.
- .ics import: a time changed in another calendar (an end removed, or a different length) is no longer replaced by malplan's own time note.
- 말로 고치기: when the AI fails, it says why (HTTP error, timeout, a cut-off Claude reply, or the local model's state) instead of always "AI에 연결하지 못했습니다".

## 0.2.31 (2026-12-10, not published)

- Parser: "밤 12시" or "자정" in a repeat moves every day of it to the next ("매주 금요일 밤 12시 백업" is every Saturday at 0:00, marked "다음 날로 해석함"). "이달 말경", "월말경" and "15일경" read 경 like 쯤. "2027년 12월 말" and "다음 해 3월 말" are that year's month end; "3개월 말" is no date.
- 말로 고치기: a time alone ("오후 5시로") on an undated task makes it today's, keeping the time; "하루 미뤄 자정으로" is the end of the shifted day.
- An item exported to .ics and imported back keeps its time: 미정, a slot such as 점심, a time with no end and an end 24 hours later no longer come back as other times.
- Claude: a reply cut off at the length limit says so instead of failing to read; API errors are told apart by the SDK's error classes (SDK 1.19).
- Google Drive sync: pruning an MCP log on Drive waits until Drive has the snapshot that folded those lines, and a reconnect never trims another PC's MCP log.
- Google sign-in: a request from another program to the sign-in port no longer ends the wait.
- The MCP settings and the storage settings say to copy the MCP config again after moving the folder.
- The global shortcut warning is checked again when settings close. The tab editor's "분류 추가" row and the confirm footer on narrow windows look as designed again.
- Build: the workflows no longer leave the checkout token in .git/config; development dependencies have no known vulnerabilities.

## 0.2.30 (2026-12-09)

- The global shortcut now defaults to Ctrl+Alt+M: Ctrl+Alt+Space is the Claude app's, and whichever started first took it. A saved shortcut is kept, so change it under 시작 · 창 if it is still Ctrl+Alt+Space. If the shortcut cannot be registered at start, the main screen says so, with a button to the setting (before, only the settings page did).
- Google Drive sync: an MCP log the MCP server pruned stays pruned; before, every round added the pruned lines back, so it never shrank and Drive's copy kept growing.
- A failed Drive round says why: Google refused it (HTTP 403), Google was briefly unavailable (429, 5xx), the snapshot is damaged, or the network.
- A development build (`tauri dev`) keeps its own default folder, `sync-dev`, so test items never reach the installed app's folder, Drive or other PCs.

## 0.2.29 (2026-12-09)

- Google Drive sync: schedules the MCP server adds keep reaching other PCs after their first upload, and are no longer lost by disconnecting and connecting again. Two PCs connecting for the first time at the same moment merge their data instead of one overwriting the other. After a folder switch or a reconnect, entries only that folder held are no longer hidden by Drive's older data (and pruned a week later). A sync round running during a folder switch no longer makes the next round overwrite Drive. Signing in again right after disconnecting no longer revokes the new sign-in.
- Hidden in the tray, the app refreshes every 5 minutes instead of not at all, so reminders fire for items another PC, Drive or the MCP server added meanwhile.
- A task with a time but no date ("오후 5시까지 보고서 제출", "점심 메뉴 정하기") is due today at that time, instead of an undated task that dropped the time.
- "밤 12시", "자정" or "24시" with no date is tonight's midnight, tomorrow at 0:00, marked "다음 날로 해석함" on the confirm screen. "자정으로" in 말로 고치기 is the end of that item's day.
- "12/30~1/2" and "10/28~30" are date ranges.
- "이달 말", "다음 달 말", "월말" and "12월 말" are that month's last day, marked "날짜 확인"; "월초", "다음 달 초", "중순", "연초" and "연말" are marked "날짜 확인" too.
- 밤 inside another word stays in the title: "밤샘 공부하기" no longer becomes "샘 공부하기".
- 음력 yearly repeats: clearing the start date no longer crashes the screen. Exporting to .ics and importing keeps the interval, end date and skipped dates. "내년 음력 3월 5일" and "2027년 음력 3월 5일" read that year's lunar date, and an impossible one ("음력 3월 31일") is marked "날짜 확인" instead of read as a solar date.

## 0.2.28 (2026-12-08)

- Deleting one occurrence (or "이후 전부") of a repeating item from the right-click menu no longer brings back a title or done mark that changed while the menu was open.
- The input preview marks a time past midnight with "다음 날", as the panes do.
- Reading and appending to the sync logs no longer copies a whole log per line.

## 0.2.27 (2026-12-08)

- Google sign-in: a sign-in that leaves the Drive permission unticked is refused with a note to allow it, instead of connecting and then failing every sync. A failed sign-in names Google's reason (for example invalid_client) instead of "HTTP 400".

## 0.2.26 (2026-12-07)

- Google Drive sync is switched on in release builds: 저장 · 백업 shows "Google로 로그인해 Drive 연결". Only the app's hidden Drive space (`drive.appdata`) is used.

## 0.2.25 (2026-12-07)

- 음력 yearly repeat for 음력 생일 and 제사: "매년 음력 3월 5일" or "음력 3월 5일 매년" in the input, or "매년 (음력)" in the repeat menu, which shows the next solar date. "음력 3월 5일" alone is the next such day. A 30일 that a year lacks falls on 29일; dates are computed for 2020–2050. Exported to .ics as dates other calendars read, and brought back as the rule by malplan. Versions up to 0.2.24 cannot read such an item and show a storage warning instead.

## 0.2.24 (2026-12-07)

- Times are written one way everywhere: 9:00, 16:00, 19:30 (24-hour, no leading zero), instead of "16시" next to "19:30". Panes, details, search, the input preview, reminders and MCP answers all change.

## 0.2.23 (2026-12-07)

- Parser: "PM 3시", "AM 9시", "3:30 pm", "PM 3" are times; "RAM 8기가", "PM 2.5", "PM 2차 면접" are not. "오전 11:00~오후 1:00" and "14:00부터 16:00까지" read both ends.
- Holiday API: saving the same key after a failure tries again; a new key does not keep the old error.
- AI settings: a late answer from an earlier model list or connection test no longer replaces the latest one. A model download that failed its hash check starts from zero.
- A reminder at the start time says "지금", not "0분 후".
- Confirm screen: "+ 항목 추가" stays on one line, and each checklist entry is one row (box, text, delete).

## 0.2.22 (2026-11-30)

Replaces 0.2.21, which was built but never published. Includes everything listed under 0.2.21, plus:

- API keys: nothing is deleted from the Credential Manager before the keys have loaded, and keys from an earlier version leave app storage only once they are safely moved.
- Google Drive sync: snapshots merged from two devices keep each device's progress; a device reconnecting merges its log with the one on Drive instead of replacing it; disconnecting mid-sync leaves nothing behind; an expired sign-in stops retrying and says so; sign-in can be cancelled.
- Local AI: a server that exits while starting (an older graphics driver) is noticed at once and restarted on the CPU; the startup warm-up no longer saves a cache that a real request overlapped. After the model change, the first run asks to download the new model.
- Detail view: a checklist tick followed by an edit or a done toggle no longer brings back the old state.
- Recurring tasks every two or three years, or starting in the future, show as upcoming instead of done.
- "메모 지우고 메모에 … 추가" no longer brings the old note back; with no categories the confirm screen and the AI edit request still work; a timed multi-day event survives an ICS export and import.
- Parser: "오늘부터 3주 뒤 금요일" and "지금으로부터 2주 후 월요일".

## 0.2.21 (2026-11-26, not published)

- API keys (Claude, Gemini, OpenRouter, custom server) are kept in the Windows Credential Manager instead of the app's storage; keys saved by an earlier version are moved there at start.
- Google Drive sync (sign in with Google, the app's own hidden Drive space) is built in, and shows once the release build has its Google client.

## 0.2.20 (2026-11-25)

- Calendar headers: the prev/next arrows no longer shift between 9월 and 10월 in the month pane, nor from week to week in the week pane.

## 0.2.19 (2026-11-25)

- Local AI model: Gemma 4 E2B (2.8GB) replaces Qwen3 4B. On the held-out sentences it gets 97% right instead of 92%, and on a CPU it answers a little faster (median 2.3s instead of 2.7s). The old model file is removed when the app starts; the new one is downloaded from AI settings, as before.
- Prompt: a place inside the title ("한강 러닝") is also given as the place, and household bills are an example of a personal task.

## 0.2.18 (2026-11-25)

- Parser: "3주 뒤 금요일" is the Friday of the week three weeks away, as "다음주 금요일" is next week's; it used to be today plus 21 days with 금요일 left in the title.
- "…해보기", "알아보기", "물어보기", "찾아보기" read as tasks ("저녁먹자고 해보기"); "영화 보기" stays an event.

## 0.2.17 (2026-11-20)

- Local AI: the warmed prompt cache is saved and loaded on the next start, so the first request after the server starts takes about 3s instead of 12s (Ryzen 5 5600X). The model no longer answers `placeGuessed`; a place the AI filled in is badged when it differs from the rules'. Warm requests: median 3.0s → 2.5s, same accuracy.
- Local AI runs on the GPU through Vulkan when there is one, and on the CPU as before when not. On an RTX 3060 Ti a request takes about 0.25s (CPU: about 2.5s). The installer grows by about 4MB (13.2MB → 17.2MB).

## 0.2.16 (2026-11-20)

- Tab editor: Enter in "분류 추가" adds the category; it used to reload the whole window.
- Parser: "22:00~24:00" ends at midnight, "오전 11:00~1:00" ends at 13:00, "새벽 2시~2시 30분" stays in the morning; "한 시간 후", "십분 뒤", "두 시간 반 후" count from now.
- The sentence input's preview says "일정 N개" when the line opens several cards.
- Week pane in day steps: picking a week shows that week.
- A 시간대 item reminded ahead says when it is ("12시 · 식당 (내일)"); undecided items offer only default or none.
- 말로 고치기: "장소 지우고 메모 지워" clears both.
- An invalid colour code shows the colour in use again.

## 0.2.15 (2026-11-19)

- 말로 고치기: "장소 지워", "메모는 없애줘" empty the field (the AI used to leave it as it was). An AI reply with an empty place or note no longer clears it unless the request asks to remove it.
- AI with a custom server: a server with no model name no longer gets the reply-schema option, which some servers reject.
- Model download: 일시정지 works at once even while a retry waits; a slow line that keeps dropping keeps going; a resume the server refuses starts over instead of failing every time.

## 0.2.14 (2026-11-19)

- An item can hold a checklist of small steps ("여권 챙기기"), ticked in the item's detail view; a repeating item shares one list.
- 말로 고치기: a new date moves a multi-day item whole; an undated task given "오늘" or "오늘 3시" gets that date and time. MCP edit_schedule refuses what the edit screen would refuse.
- Parser: "새벽 2시~4시" and "밤 10시~12시" keep their meridiem, "오전 12시" is midnight, "오늘 2시간 후" late at night is tomorrow, "0일마다" is not a repeat.
- .ics import: importing malplan's own export again keeps checklists, reminders and completions; repeats whose end cannot be read, or limited to some months, come in as one day instead of every day for good; times near a daylight-saving change are right.
- Reminders: a 시간대 item follows its own setting (none, or a lead before the slot); an undecided item set to none leaves the morning summary; 아무때나 has no reminder field.
- Search opens an ended repeat on its last real occurrence and finds checklist steps.
- Fixes: a load failure shows the real error; a late AI answer no longer lands on a new form; no "오늘까지만 반복" on a repeat that has not started; clicking an item in a crowded month cell no longer pins its list; the item detail shows the latest version; a duplicate starts unticked.
- Sync files are on disk before they replace the old ones; MCP on PCs with Korean names no longer share one log file.

## 0.2.13 (2026-11-18)

- Import another calendar's .ics file (마이페이지 → 저장 · 백업): time zones, all-day and multi-day events, repeats with COUNT and exceptions; new items go to a "가져옴" category, and importing the same file again updates them.
- Drag an item to another day in the week and month panes; a repeating item moves only that occurrence. Undo from the toast.
- "10분 후", "2시간 뒤" count from now; "10분 후 회의, 내일 3시 치과" opens two cards.
- Right-click a day for "11/25에 추가"; a repeating item offers 이 일정만 / 이후 전부 / 반복 전체 삭제; every item offers 복제.
- A tab can have its own colour.
- Keyboard: the month grid moves with the arrow keys (one day in the Tab order), and so do the tabs.

## 0.2.12 (2026-11-17)

- Keyboard shortcuts: / focuses the sentence input, T goes to today, ←/→ step a day, Ctrl+Z reverts the last change (listed in 설정 → 정보).
- Month pane: pointing at "+n" shows the day's full list; clicking the day pins it until it is clicked again, somewhere else is clicked, or Escape.
- Week pane: "+n" under a crowded day opens that day.
- Search finds category names too; ↓/↑ move between the box and the results; more than 50 hits says so.
- 백업에서 복원 offers 완전히 되돌리기, which also deletes what the backup does not hold (the button says how many items).
- A morning notification lists unfinished tasks from earlier days.
- MCP: new edit_schedule (the app's 말로 고치기, with a preview first), delete_schedule and uncomplete_task; MCP servers started by several Claude apps on one PC take turns, so changes made at the same moment are no longer lost.

## 0.2.11 (2026-11-17)

- Turning 반복 off on one date of a repeating item keeps the scope choice: 이 일정만 makes that date a one-off and the series goes on. It used to turn the whole series into one item. A done date moved elsewhere stays done.
- 이후 전부 refuses an end date before the chosen day instead of quietly ignoring it.
- An item that runs past midnight ("밤 10시~새벽 1시") also shows at the top of the next day as "~1시 · 전날부터", and its time reads "22시–다음 날 1시".
- Sync: a deletion survives merging with another copy of the folder (the deletion mark is kept a year); a cloud copy of a log no longer makes every refresh rewrite and re-upload the log; a failed refresh shows on the main screen.
- A reminder due in the very minute an item is added or reminders are turned on still fires.
- "0시 5분 전" reads as 23:55 the day before.
- When the AI answers in a form the app cannot read, the note says so instead of disappearing.
- A new folder gets the default categories even if an item was saved before it loaded; choosing the folder already in use does nothing; the merge question says how many unsaved changes will go to the new folder.
- Many tabs scroll sideways instead of widening the month pane; a category made in the edit form gets the least-used colour like everywhere else.

## 0.2.10 (2026-11-16)

- Merging folders no longer brings back an item the source folder deleted (it came back with a few fields when the deletion had been tidied away there).
- An item whose category was deleted on another device, or left out by a folder merge, shows under 미분류 instead of without a color and outside every tab.
- The 저장 데이터 경고 left by an edit to an item deleted long ago no longer stays forever.
- Editing a 기간 end date or an end time: a half-cleared field no longer saves as "no end". Clear it with the × next to it.
- Faster with many repeating tasks: 밀린 할 일 and the list page compute about ten times faster, and the panes reuse their results between redraws.
- The minute refresh reads the sync folder only when a file in it changed.

## 0.2.9 (2026-11-16)

- Merging a folder into one with data keeps both folders' items: nothing from either side is hidden, and items deleted long ago no longer come back.
- A cloud client's copy of a log ("log-a (1).jsonl", "log-a - 복사본.jsonl") is read as part of that device's log. It used to be dropped, or unreadable with a space or parenthesis in its name.
- A PC that no longer writes to the folder (replaced or reinstalled) no longer stops compaction.
- Internal: one rule decides what a completion is stored under, and the local model is described in one place.

## 0.2.8 (2026-11-16)

- Saving an edit applies only the fields you changed, so a title or a check made on another device meanwhile is kept.
- Finish tasks from more places: 밀린 할 일 and 날짜 없는 할 일 rows have a check button; the item details have 완료 / 완료 취소 and 삭제; a check can be undone from the toast.
- Right-click an item for 열기, 수정, 완료, 삭제, or a tab for 탭 편집.
- 저장 · 백업 → 백업에서 복원 (JSON): records come back by id, records added since stay, nothing is deleted. The file is applied only after 복원.
- A time may end the next day ("밤 10시~새벽 1시"); the form marks it "다음 날 끝남".
- The morning "시간 미정" summary comes on the first check between 8 and noon, not only at 08:00.
- An event no longer shows a completion left from when it was a task; a finished repeating task can be unticked from the list.
- Sync: a device that has the logs but not yet the snapshot does not compact; a snapshot that briefly goes missing no longer empties the board; a save retried later keeps its edit time; changes waiting to be saved survive quitting the app.
- When several sentences go to the AI at once and only some fail, the note says how many.
- Reminder leads read the same everywhere, and an item can pick 5 or 15 minutes.
- Faster: missed dates are remembered per item, and typing in the sentence input no longer redraws the board.
- Layout: arrows beside the pane titles, long tab names end in "…", the desk theme uses the shared numeral sizes, and in a narrow window the sentence input stays at the top.

## 0.2.7 (2026-11-12)

- Sync: ticking different days of a repeating task on two devices keeps both. Items added on this version still show on devices running 0.2.6 or older.
- Sync: two devices compacting at once (a cloud folder syncing late) no longer lose entries; a device keeps folded entries for 7 days after the compaction.
- Local AI starts on a free port, so another program on port 8357 no longer blocks it.
- Editing: 말로 고치기 "하루 미뤄" on an undated task makes it a dated task; the custom AI server's key is cleared when its address points to another server.
- A failed update install says so, and the app checks for updates once a day. Folder switch, model delete and autostart failures are shown.
- Ctrl+F does not open search over an open dialog; a reminder lead set elsewhere shows as itself in the form.
- Rules without AI no longer treat 공모, 동기, 시험, 영화 as category clues.
- MCP rejects dates that do not exist.
- Release builds: actions pinned to commits, the signing key kept out of npm steps, redirects checked against allowed addresses.

## 0.2.6 (2026-11-08)

- Editing: turning repeat off on one occurrence makes a single item on that date; the repeat interval field can be cleared while typing; an AI-proposed new category name can be edited.
- After midnight, views left on today move to the new day.
- 밀린 할 일: a picked date moves items only on the 옮기기 click, not while typing.
- Deleting a category no longer empties the 전체 filter view. Dragging the custom colour saves once.
- A late 말로 고치기 answer no longer closes another item's details.
- .ics export: every-other-week counts from Sunday (WKST=SU); a late event without an end lasts an hour into the next day.
- Local AI: a real start error shows after a former "no model" state; stopping during startup no longer makes the next request wait 60 s.
- MCP: a locked sync file fails the call instead of reading as empty.
- AI examples skip corrections for renamed or deleted categories.

## 0.2.5 (2026-11-08)

- New categories where you pick them: a 새 분류 button beside the category field in 새 항목 확인, and a "분류 추가" field at the bottom of the 전체 filter and in the tab editor. A name already in use picks that category.
- Unsaved changes or an unreadable sync folder show as a bar above the board, with a link to 저장 설정.
- A range with a time ("11/3~11/5 오후 2시") exports to .ics as 14:00 on each day, matching reminders and the day view, instead of one long event.

## 0.2.4 (2026-11-08)

- AI settings: 연결 테스트 for online and custom servers names what to check; 모델 목록 받기 offers the server's models. Key, address and model save as typed and show what is saved. Keys are kept per provider.
- No edit is lost: a failed save (a locked OneDrive or NAS file) keeps the change and retries; edits made while loading or switching folders wait and are saved once the folder is ready; a failed load retries every minute.
- Sync folders: a new device's starter categories no longer undo renames or deletions from other devices; a cloud "conflicted copy" or other stray file no longer blocks loading; a log line cut inside a Hangul character costs only that line; merging into a folder with a snapshot keeps both.
- A range task checked on any day of its range is done.
- Reminders: "없음" means no reminder (the default is its own choice); moving an item later the same day reminds again; after sleep, items that already started do not fire in a burst.
- Rules without AI pick a category from the sentence's words (회의 → work, 과제 → school, …); a category name counts only at a word's start (고등학교 is not 학교); "한시 인하" is no longer read as 1시.
- MCP: several tool calls at once no longer overwrite each other.
- Moving an overdue recurring task no longer arrives already done; clearing part of a repeat's end date no longer makes it endless.

## 0.2.3 (2026-11-04)

- AI 변환 can use any OpenAI-compatible server (Ollama, LM Studio, self-hosted): enter its address, an optional key and a model name. External servers need https; plain http works only on this PC and private networks.

## 0.2.2 (2026-11-02)

- AI category picks are more accurate: prompt examples now use your own category names, and broad categories like 개인 are chosen last. Held-out test sentences: category 71 → 78 of 90, overall 90% → 92%.

## 0.2.1 (2026-11-01)

- First update delivered through the in-app updater (checks the 0.2.0 → 0.2.1 path end to end). No other changes.

## 0.2.0 (2026-11-01)

- Automatic updates: right after start the app checks GitHub Releases and offers 나중에 / 지금 업데이트; 마이페이지 → 정보 has 업데이트 확인. Updates are signed and verified before installing. Install 0.2.0 by hand once; later versions arrive in the app.
- Releases are built by GitHub Actions from a version tag.

## 0.1.1 (2026-11-01)

First release with a download.

- New app icon (a speech-bubble calendar) with a simpler version for the tray and taskbar.
- Smaller bundle: only the llama.cpp files llama-server needs.
- README in Korean (default, README.md) and English (README.en.md) with logo, badges, screenshots and a flow diagram; MIT license.

## 0.1.0 (2026-10-25)

First public version (beta, Windows).

- Natural-language entry with a confirm screen; rule-based Korean date/time parser (86.7% of schedule expressions on the public test set).
- Local AI (Qwen3 4B via llama.cpp) for title, kind, category and place, with optional Claude, Gemini or OpenRouter keys.
- Today / week / month views, category tabs, year/month/week pickers, overdue list with missed dates.
- 말로 고치기: edit a saved item by saying what to change.
- Folder sync with per-device logs and field-level merge.
- MCP server for Claude Code, Claude Desktop, Gemini CLI, Antigravity and Codex.
- Four themes in light and dark, high contrast, text size; Korean holidays, reminders, search, ICS export, backups.
- Single instance, content security policy, crash screen, log file, per-user NSIS installer.
