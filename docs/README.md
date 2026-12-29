# Daycat usage levels

**Shift-click** the ruler, then open **⚙ Daycat preferences → Usage level**. Choose a level to see its controls and try a short example.

| Level | Context selector | Click a tagged interval | Close a marked window |
| --- | --- | --- | --- |
| [0 · Indicator only](levels/level-0.md) | Hidden | Open agenda | No close handling |
| [1 · Window contexts](levels/level-1.md) | **Super** → 🐈 beside Search | Open agenda | Keep saved marks |
| [2 · Indicator controls](levels/level-2.md) (default) | Beside Search | Pin one context | Keep saved marks |
| [3 · Multiple contexts](levels/level-3.md) | Beside Search | Select event tags. **Ctrl-click** to add or remove pins. | Keep saved marks |
| [4 · Panel context menu](levels/level-4.md) | Left of **Activities** | Same as Level 3 | [Choose what to close](levels/level-4.md#before-a-window-closes) |

## What makes a context

A **tag** names a context. Daycat uses the first nonempty calendar category, then falls back to the title prefix. With no category, `Research: Read paper` today and `research: Write notes` tomorrow share one context. A different occurrence can move the cat without changing your windows.

A **mark** links one window to a tag. Two browser windows can have different marks. A single PDF window can belong to both Research and Teaching. At Levels 1–4, press **Super** and use the controls beside that window’s **×** to change its marks.

The **active contexts** decide which marked windows you need now. Change them in the **🐈** menu or, from Level 2, on the ruler. Switching contexts leaves the marks themselves intact.

## What happens on a switch

Enable [WindowKeep on GNOME 50 Wayland](../README.md#turn-contexts-on) for automatic closing and reopening. **Save your work first.** Daycat requests a normal close. An app may ask you to save or decline to close. A usable launcher can reopen an app even when [some contents cannot be restored](../README.md#supported-apps-for-context-saving).

Suppose you switch from **Research** to **Teaching**.

| Window | Result |
| --- | --- |
| Chat with no marks | Stays open. |
| PDF marked for both | Stays open in the same window. |
| Editor marked only for Research | Daycat saves its layout and requests a close if it can relaunch the editor. |
| Saved browser window marked only for Teaching | Reopens once if missing. |

**A calendar gap leaves windows alone** when no extra tags are pinned. At Levels 3–4, extra pins still apply during gaps. Choosing **No context** explicitly puts away all marked windows that Daycat can reopen and pauses calendar switching.

## Changing levels

- **Between 3 and 4**, the selector moves and close confirmation changes. Active tags and window marks stay the same.
- **From 3 or 4 to 1 or 2**, a fixed selection keeps its first tag. If you were following the calendar with extra pins, Daycat drops the pins and follows one scheduled tag. This can change which windows are open.
- **Level 0** pauses switching without closing anything. Your saved marks remain available when you turn contexts back on.

## Closing and returning

At Levels 1–3, closing a window keeps its saved marks. For an active context, use **Undo** when offered or reactivate the context later. At Level 4, [choose whether to close the window or leave a context](levels/level-4.md). An app quitting on its own never means “forget this window.”

Daycat remembers **Follow calendar**, manual selections, extra pins and **No context** across reloads and logins. At login, Follow calendar uses the current schedule. A cached ruler preview alone cannot switch windows. See [window recovery](window-state.md) for shutdown, tiling, privacy and backups.
