// texlab（LSP）客户端：文档同步（didOpen / didChange / didClose）与请求发送。
// 只管协议、URI 和版本号，不碰编辑器状态；工作区根与缓冲区都由 App 通过回调提供。
// 请求结果的形状换算在 lspProtocol.ts（纯函数），这里只负责收发。

import type { EditorPosition } from "nsh/base";
import { normPath } from "./fsx";
import { toLspPosition } from "./lspProtocol";

/** 引擎上 LSP 需要的那一小块能力（便于单测时替换成假的）。 */
export interface LspTransport {
  readonly hasLsp: boolean;
  lsp(method: string, params: string): Promise<string>;
  lspNotify(method: string, params: string): void;
}

/** 工作区里的相对文件名 → 给服务器的 file:// URI（空格按 %20 转义）。 */
export function fileUriOf(root: string, name: string): string {
  const d = normPath(root);
  return `file:///${normPath(d ? `${d}/${name}` : name).replace(/ /g, "%20")}`;
}

/** 服务器给的 file:// URI（或绝对路径）→ 工作区相对路径；不在工作区里就原样返回。
 *  texlab 回的是 file:///D:/… 这种 URI，以前直接当路径用，跳定义就打不开文件。 */
export function relativeNameOf(root: string, file: string): string {
  let f = file.replace(/^file:\/\/\/?/, "");
  try {
    f = decodeURIComponent(f);
  } catch {
    /* 非法转义：保持原样 */
  }
  f = normPath(f);
  const d = normPath(root);
  return d && f.toLowerCase().startsWith(d.toLowerCase() + "/") ? f.slice(d.length + 1) : f;
}

export class LspClient {
  private docs = new Map<string, { version: number; text: string }>(); // 已在服务器里打开的文件 → 版本号、最后送去的文本

  constructor(
    private transport: LspTransport,
    private root: () => string,
    private buffer: (name: string) => string | undefined,
  ) {}

  /** 引擎重启（openLsp）后服务器里的文档全没了：清掉记住的版本。 */
  reset(): void {
    this.docs.clear();
  }

  /** 缓冲区与服务器一致：没打开过就 didOpen，打开过但文本变了就 didChange（整篇）。 */
  sync(name: string): void {
    if (!this.transport.hasLsp) return;
    const text = this.buffer(name);
    if (text == null) return;
    const doc = this.docs.get(name);
    if (!doc) {
      this.docs.set(name, { version: 1, text });
      this.transport.lspNotify(
        "textDocument/didOpen",
        JSON.stringify({ textDocument: { uri: fileUriOf(this.root(), name), languageId: "latex", version: 1, text } }),
      );
      return;
    }
    if (doc.text === text) return;
    doc.version++;
    doc.text = text;
    this.transport.lspNotify(
      "textDocument/didChange",
      JSON.stringify({ textDocument: { uri: fileUriOf(this.root(), name), version: doc.version }, contentChanges: [{ text }] }),
    );
  }

  /** 文件（或整个文件夹）在磁盘上没了或改了名：didClose 后忘掉它们，返回忘掉的名字。 */
  closeUnder(name: string): string[] {
    const gone = [...this.docs.keys()].filter((k) => k === name || k.startsWith(`${name}/`));
    for (const k of gone) {
      if (this.transport.hasLsp) {
        this.transport.lspNotify("textDocument/didClose", JSON.stringify({ textDocument: { uri: fileUriOf(this.root(), k) } }));
      }
      this.docs.delete(k);
    }
    return gone;
  }

  /** 以 `name` 的 URI + 位置发一个请求；失败只记日志，答 null。 */
  async ask(method: string, name: string, position: EditorPosition): Promise<any> {
    try {
      const raw = await this.transport.lsp(
        method,
        JSON.stringify({ textDocument: { uri: fileUriOf(this.root(), name) }, position: toLspPosition(position) }),
      );
      return JSON.parse(raw);
    } catch (error) {
      console.log(`[phitex-desk] lsp ${method} failed: ${(error as Error).message}`);
      return null;
    }
  }
}
