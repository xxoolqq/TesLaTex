// 编辑器缓冲区：文件名（相对工作区）→ 尚未落盘的文本。
// 重命名文件或文件夹时，它自己与子树里的键一起跟着换；名字换算的规则只在这里写一次。

/** 重命名 from → to 后，旧键 k 对应的新键（不在旧名下就原样返回）。 */
export const remapName = (from: string, to: string, k: string): string =>
  k === from ? to : k.startsWith(`${from}/`) ? to + k.slice(from.length) : k;

export class Buffers {
  private map = new Map<string, string>();

  has(name: string): boolean {
    return this.map.has(name);
  }
  get(name: string): string | undefined {
    return this.map.get(name);
  }
  set(name: string, text: string): void {
    this.map.set(name, text);
  }
  delete(name: string): void {
    this.map.delete(name);
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
  entries(): [string, string][] {
    return [...this.map.entries()];
  }
  clear(): void {
    this.map.clear();
  }

  /** 重命名文件或文件夹：它自己与子树里的缓冲键跟着换，返回受影响的旧名。 */
  rename(from: string, to: string): string[] {
    const affected = this.keys().filter((k) => k === from || k.startsWith(`${from}/`));
    for (const k of affected) {
      const text = this.map.get(k)!;
      this.map.delete(k);
      this.map.set(remapName(from, to, k), text);
    }
    return affected;
  }
}
