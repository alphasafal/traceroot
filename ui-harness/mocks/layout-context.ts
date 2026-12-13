export function useLayout() {
  return {
    aiPanelOpen: false,
    setAiPanelOpen: () => {},
    setAiContext: () => {},
    setAiInitialSessionId: () => {},
    registerAiHost: () => () => {},
    loopsEnabled: true,
  };
}
