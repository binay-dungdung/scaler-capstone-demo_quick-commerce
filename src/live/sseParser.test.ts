import { describe, expect, it } from 'vitest';
import { SseParser, type ServerSentEvent } from './sseParser';

function parse(chunks: string[], initialId = '') {
  const events: ServerSentEvent[] = [];
  const retries: number[] = [];
  const comments: string[] = [];
  const parser = new SseParser(
    {
      onEvent: (event) => events.push(event),
      onRetry: (ms) => retries.push(ms),
      onComment: (text) => comments.push(text),
    },
    initialId,
  );
  chunks.forEach((chunk) => parser.push(chunk));
  return { events, retries, comments, parser };
}

describe('SseParser', () => {
  it('reads events the way Spring writes them, without a space after the colon', () => {
    const { events, parser } = parse([
      'retry:3000\n\n',
      'event:order\nid:1.0\ndata:{"status":"CONFIRMED"}\n\n',
      'event:delivery\nid:3.1\ndata:{"status":"WAITING_FOR_RIDER"}\n\n',
    ]);

    expect(events).toEqual([
      { event: 'order', data: '{"status":"CONFIRMED"}', lastEventId: '1.0' },
      { event: 'delivery', data: '{"status":"WAITING_FOR_RIDER"}', lastEventId: '3.1' },
    ]);
    expect(parser.currentLastEventId).toBe('3.1');
  });

  it('puts an event back together from pieces split anywhere, CRLF included', () => {
    const text = 'event: order\r\nid: 2.0\r\ndata: {"a":1}\r\n\r\n';
    for (let size = 1; size <= text.length; size++) {
      const chunks: string[] = [];
      for (let i = 0; i < text.length; i += size) {
        chunks.push(text.slice(i, i + size));
      }
      expect(parse(chunks).events, `pieces of ${size}`).toEqual([
        { event: 'order', data: '{"a":1}', lastEventId: '2.0' },
      ]);
    }
  });

  it('accepts lines ending with CR alone', () => {
    expect(parse(['data:x\rdata:y\r\r']).events).toEqual([{ event: 'message', data: 'x\ny', lastEventId: '' }]);
  });

  it('joins data lines with newlines and calls an unnamed event a message', () => {
    expect(parse(['data:first\ndata:\ndata: third\n\n']).events).toEqual([
      { event: 'message', data: 'first\n\nthird', lastEventId: '' },
    ]);
  });

  it('passes on heartbeat comments and retry times, and ignores unknown fields', () => {
    const { events, retries, comments } = parse([':heartbeat\n\nretry:2500\nretry:soon\nfoo:bar\n\n']);

    expect(events).toEqual([]);
    expect(comments).toEqual(['heartbeat']);
    expect(retries).toEqual([2500]);
  });

  it('keeps the last id across events, starting from the one it was given', () => {
    const { events } = parse(['event:order\ndata:{}\n\n', 'id:5.2\n\n', 'event:order\ndata:{}\n\n'], '4.1');

    expect(events.map((event) => event.lastEventId)).toEqual(['4.1', '5.2']);
  });

  it('dispatches nothing for an event that never ends and drops a leading byte order mark', () => {
    expect(parse(['﻿event:end\ndata:{}']).events).toEqual([]);
    expect(parse(['﻿event:end\ndata:{}\n\n']).events).toEqual([{ event: 'end', data: '{}', lastEventId: '' }]);
  });
});
