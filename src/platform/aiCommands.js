export function aiCommands(native) {
  return {
    getAiSettings: () => native('get_ai_settings'),
    saveAiSettings: request => native('save_ai_settings', { request }),
    saveAiApiKey: request => native('save_ai_api_key', { request }),
    aiComplete: request => native('ai_complete', { request }),
    cancelAiRequest: requestId => native('cancel_ai_request', { requestId }),
    testAiConnection: () => native('test_ai_connection'),
  };
}
