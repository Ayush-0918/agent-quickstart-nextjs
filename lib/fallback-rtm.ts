/**
 * Fallback RTM Client
 * Prevents application crashes when Agora Signaling (RTM) is not activated
 * in the Agora Console (Error -10003: APP_ID_NO_ACTIVATED).
 */
export class FallbackRtmClient {
  private listeners: Map<string, Set<(event: any) => void>> = new Map();
  public isFallback = true;

  addEventListener(event: string, listener: (event: any) => void) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(listener);
  }

  removeEventListener(event: string, listener: (event: any) => void) {
    this.listeners.get(event)?.delete(listener);
  }

  emit(event: string, data: any) {
    this.listeners.get(event)?.forEach((fn) => {
      try {
        fn(data);
      } catch (err) {
        console.error('Error in FallbackRtmClient listener:', err);
      }
    });
  }

  async login(_options?: { token?: string }): Promise<{ channelName?: string }> {
    console.warn(
      '[FallbackRtmClient] Signaling is not activated on Agora Console. Running in resilient mode.',
    );
    return {};
  }

  async logout(): Promise<void> {
    return;
  }

  async subscribe(_channel: string): Promise<void> {
    return;
  }

  async unsubscribe(_channel: string): Promise<void> {
    return;
  }

  async renewToken(_token: string): Promise<void> {
    return;
  }

  async publish(_channel: string, _message: string | Uint8Array, _options?: any): Promise<void> {
    return;
  }
}

