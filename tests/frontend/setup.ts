import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

class MockEventSource {
  url: string;
  withCredentials: boolean;
  onerror: ((ev: Event) => void) | null = null;
  constructor(url: string, init?: EventSourceInit) {
    this.url = url;
    this.withCredentials = Boolean(init?.withCredentials);
  }
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

if (typeof globalThis.EventSource === 'undefined') {
  globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
}

afterEach(() => {
  cleanup();
});
