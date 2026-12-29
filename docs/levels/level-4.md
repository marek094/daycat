# Level 4 · Panel context menu

Level 4 keeps [Level 3’s multiple contexts and ruler gestures](level-3.md). The **🐈** selector moves from beside Search to the top bar, immediately **left of Activities**. If Activities is hidden, look near the clock. This works with the standard GNOME panel and Dash to Panel.

| Switch active contexts on the panel | Assign a window in the Super overview |
| --- | --- |
| ![The panel menu left of Activities with Research and Teaching selected](../contexts/panel.png) | ![The per-window dropdown beside the normal close button](../contexts/tags.png) |

Press **Super** and hover over a window. **+ 🐈** adds the current tag, **✓** removes it and **▾** opens the full list. Unchecking a tag here leaves the window open. The usual **×** stays in place.

## Before a window closes

Use **×** in the overview or **Alt+F4** on a window marked for an active context. Daycat pauses the request while the original window is still open. Unmarked windows and windows with only inactive marks close normally.

| One matching context | Several matching contexts |
| --- | --- |
| ![Close a Research window, leave Research or cancel the request](../contexts/close.png) | ![Choose which active contexts to update before closing](../contexts/close-shared.png) |

| Choice | Window | Marks and active contexts |
| --- | --- | --- |
| **Don’t close** or **Esc** | Stays open, including unsaved work. | Nothing changes. |
| **Remove window** | Requests a normal close. The app can still ask you to save. | Removes the selected marks once the app closes. Keeps all other marks and leaves the active contexts unchanged. |
| **Close context** | Daycat puts away windows it can relaunch unless another active context needs them. | Deactivates the selected contexts and keeps all marks for your return. |

If several active contexts share the window, select one or more before removing marks or closing contexts. Inactive marks are never offered for removal here.

Suppose **Research** and **Teaching** are both active and share a PDF. Select only Research and choose **Close context**. The PDF stays open for Teaching. Research-only windows can close. If you choose **Remove window** instead, the PDF closes, keeps its Teaching mark and waits for Teaching to be activated again.

If you cancel the app’s own save prompt, the window keeps its marks. A [delayed close](../window-state.md#maintaining-contexts) can trigger a second question because Daycat cannot tell whether you canceled the first request.

## What happens to the calendar

- Closing an extra pin leaves **Follow calendar** running if another context remains active.
- Closing a scheduled context pins the remaining tags so the same event cannot immediately bring it back.
- Closing the last active context selects **No context**, even during a calendar gap. Click the time cat to resume the schedule.

## Remember a choice

When exactly one active context matches the window, you can remember **Remove window** or **Close context** for that context or for all contexts. A specific choice takes priority over the general one. **Don’t close** and **Esc** never save a preference. Multiple matching contexts always require a selection.

To clear saved choices, **Shift-click** the ruler and open **⚙ Daycat preferences → Usage level → Remembered window close choices → Reset**.

## If the app has already closed

An app can handle its own title-bar **×** or **Quit** before GNOME can pause the request. Daycat keeps the saved marks and ignores remembered choices. For a window in an active context, it asks what to do after the close.

- **Reopen window** uses the last available layout. It cannot recover unsaved work. If reopening is unavailable, the dialog offers **Dismiss**.
- **Esc** leaves the window closed with its saved marks.
- **Remove window** and **Close context** still apply to the selected contexts. A shared window that already closed stays closed until you reopen it or reactivate one of its contexts.

Daycat skips these questions when it closes windows during a switch or GNOME confirms logout or shutdown. See [window recovery](../window-state.md) for what survives a restart and how layouts are stored.

[← Multiple contexts](level-3.md) · [All levels](../README.md)
