// The data hooks, answered from the scene's fixture instead of the API.
const w = window as unknown as { __detail: unknown; __traces: Map<string, unknown> };
export const rcaInProgress = (s: string | null) => s === "pending" || s === "running";
export function useSignal() {
  return { data: w.__detail, isPending: false, isPlaceholderData: false, error: null };
}
export function useSignalTraces() {
  return { data: w.__traces, isPending: false };
}
export function useSetSignalStatus() {
  return { mutate: () => {}, reset: () => {}, isPending: false, error: null };
}
export function useRequestSignalRca() {
  return { mutate: () => {}, isPending: false, error: null };
}
