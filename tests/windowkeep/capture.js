// Stand-in for the installed WindowKeep module, including a version that
// unexpectedly includes an unmarked window.
export async function capture(name, selected) {
    const windows = [...selected];
    if (windows[0].extraWindow)
        windows.push(windows[0].extraWindow);
    return {name, windows: windows.map(w => ({stableSequence: w.get_stable_sequence()}))};
}
