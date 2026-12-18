export type UpdateState = { version: string; ready: boolean; manual: boolean };
export type UpdateCheck = "found" | "current" | "failed";

/**
 * Upstream GitHub update checks are disabled for the custom Richeh Files build.
 */
export const startUpdates = (
  _onChange: (update: UpdateState | null) => void,
  _releaseCandidates: boolean,
  _onAppImageMoved: (file: string) => void = () => {},
) => ({
  install: async () => {},
  check: async (): Promise<UpdateCheck> => "current",
  setReleaseCandidates: (_on: boolean) => {},
});
