export interface SseEvent {
  event: string;
  data: string;
}

/**
 * Async generator that reads a streamed SSE Response and yields parsed events.
 *
 * - Buffers partial frames across network chunks.
 * - Ignores comment/heartbeat lines (lines starting with ':').
 * - Skips blocks with no data field.
 */
export async function* parseSseStream(response: Response): AsyncGenerator<SseEvent> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      if (!part.trim()) continue;

      let event = 'message';
      let data = '';

      for (const line of part.split('\n')) {
        if (line.startsWith(':')) continue; // heartbeat / comment
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data = line.slice(6);
      }

      if (data) yield { event, data };
    }
  }
}
