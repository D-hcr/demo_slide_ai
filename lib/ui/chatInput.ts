export const CHAT_INPUT_MIN_HEIGHT = 72
export const CHAT_INPUT_MAX_HEIGHT = 220

export function chatInputHeight(contentHeight: number) {
  return Math.min(CHAT_INPUT_MAX_HEIGHT, Math.max(CHAT_INPUT_MIN_HEIGHT, Math.ceil(contentHeight)))
}
