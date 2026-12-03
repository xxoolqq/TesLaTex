// 引擎事件循环：不断 Engine.next()，每次拿一行 JSON 交给 onEvent。
// restart 时 cancel() 让旧循环在下一次 next() 返回后退出，避免两个循环抢同一个队列。

export class EnginePump {
  private generation = 0;

  start(next: () => Promise<string>, onEvent: (ev: Record<string, unknown>) => void): void {
    const generation = ++this.generation;
    void (async () => {
      for (;;) {
        let raw: string;
        try {
          raw = await next();
        } catch {
          return; // closed / replaced
        }
        if (generation !== this.generation) return;
        let ev: unknown;
        try {
          ev = JSON.parse(raw);
        } catch {
          continue;
        }
        if (!ev || typeof ev !== "object") continue;
        onEvent(ev as Record<string, unknown>);
      }
    })();
  }

  cancel(): void {
    this.generation++;
  }
}
