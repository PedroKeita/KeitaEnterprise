// Features built in the code but not shown yet (V2 handoff 15.4): the 2D view stays in the code, hidden until it
// has its own screen. Turn a flag on to show it again.
export const FEATURES = { view2d: false };
/** The scene mode to use: a hidden mode falls back to 3D. */
export const allowedMode = <T extends string | undefined>(mode: T): T => (mode === '2d' && !FEATURES.view2d ? '3d' as T : mode);
