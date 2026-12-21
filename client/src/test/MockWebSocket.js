import { act } from '@testing-library/react';

/** A WebSocket double: the test plays the server with serverSend / serverClose. */
export class MockWebSocket {
  static instances = [];

  static reset() {
    MockWebSocket.instances = [];
  }

  static get last() {
    return MockWebSocket.instances.at(-1);
  }

  constructor(url) {
    this.url = url;
    this.closedByClient = false;
    MockWebSocket.instances.push(this);
  }

  get params() {
    return Object.fromEntries(new URL(this.url).searchParams);
  }

  serverSend(msg) {
    act(() => this.onmessage?.({ data: JSON.stringify(msg) }));
  }

  serverClose(code = 1006, reason = '') {
    act(() => this.onclose?.({ code, reason }));
  }

  close() {
    this.closedByClient = true;
  }

  send() {}
}

export const ball = (seq, extra = {}) => ({
  seq,
  label: `0.${seq}`,
  runs: 1,
  wicket: false,
  ...extra,
});
