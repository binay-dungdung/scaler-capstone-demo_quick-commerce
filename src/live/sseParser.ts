/** One server-sent event, after the blank line that ends it. */
export interface ServerSentEvent {
  /** The event field, or "message" when the event had none. */
  event: string;
  data: string;
  /** The last id seen on the stream, as the spec keeps it across events; "" when none was sent yet. */
  lastEventId: string;
}

export interface SseHandlers {
  onEvent(event: ServerSentEvent): void;
  /** A retry field: how long to wait before reconnecting, in milliseconds. */
  onRetry?(milliseconds: number): void;
  /** A comment line, such as the server's heartbeat. */
  onComment?(text: string): void;
}

/**
 * Reads the text/event-stream format as the HTML standard defines it, from text that arrives in pieces of any size:
 * a line may end with LF, CRLF or CR, and a CRLF may be split across two pieces. Browsers' EventSource does this for
 * itself, but it cannot send an Authorization header, so the demo reads the stream with fetch and parses it here.
 */
export class SseParser {
  private buffer = '';
  private atStart = true;
  private skipLineFeed = false;
  private eventType = '';
  private data: string[] = [];
  private lastEventId = '';

  constructor(
    private readonly handlers: SseHandlers,
    initialLastEventId = '',
  ) {
    this.lastEventId = initialLastEventId;
  }

  /** The id to send as Last-Event-ID on the next connection. */
  get currentLastEventId(): string {
    return this.lastEventId;
  }

  push(chunk: string): void {
    let text = chunk;
    if (this.atStart && text.length > 0) {
      this.atStart = false;
      if (text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1);
      }
    }
    if (this.skipLineFeed && text.startsWith('\n')) {
      text = text.slice(1);
    }
    this.skipLineFeed = false;
    this.buffer += text;

    let start = 0;
    for (let i = 0; i < this.buffer.length; i++) {
      const char = this.buffer[i];
      if (char !== '\n' && char !== '\r') {
        continue;
      }
      this.line(this.buffer.slice(start, i));
      if (char === '\r') {
        if (i + 1 === this.buffer.length) {
          // The LF of a CRLF may come in the next piece
          this.skipLineFeed = true;
        } else if (this.buffer[i + 1] === '\n') {
          i++;
        }
      }
      start = i + 1;
    }
    this.buffer = this.buffer.slice(start);
  }

  private line(line: string): void {
    if (line === '') {
      this.dispatch();
      return;
    }
    if (line.startsWith(':')) {
      this.handlers.onComment?.(line.slice(1).trimStart());
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    switch (field) {
      case 'event':
        this.eventType = value;
        break;
      case 'data':
        this.data.push(value);
        break;
      case 'id':
        if (!value.includes('\u0000')) {
          this.lastEventId = value;
        }
        break;
      case 'retry':
        if (/^\d+$/.test(value)) {
          this.handlers.onRetry?.(Number(value));
        }
        break;
      default:
        // Unknown fields are ignored, as the standard says
        break;
    }
  }

  private dispatch(): void {
    const type = this.eventType;
    const data = this.data;
    this.eventType = '';
    this.data = [];
    if (data.length === 0) {
      return;
    }
    this.handlers.onEvent({ event: type === '' ? 'message' : type, data: data.join('\n'), lastEventId: this.lastEventId });
  }
}
