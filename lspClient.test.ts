// LSP 客户端：URI 换算、文档同步（didOpen/didChange/didClose）与请求发送，用假 transport 测。
import { expect, test } from "nsh/test";
import { LspClient, fileUriOf, relativeNameOf, type LspTransport } from "./lspClient";

function fake(hasLsp = true) {
  const notes: { method: string; params: any }[] = [];
  const asks: { method: string; params: any }[] = [];
  const transport: LspTransport = {
    hasLsp,
    lsp: async (method, params) => {
      asks.push({ method, params: JSON.parse(params) });
      return "null";
    },
    lspNotify: (method, params) => {
      notes.push({ method, params: JSON.parse(params) });
    },
  };
  return { transport, notes, asks };
}

test("fileUriOf / relativeNameOf：工作区相对路径与 file:// URI 互转", () => {
  expect(fileUriOf("D:/TesLaTexdoc/p 1", "src/a.tex")).toBe("file:///D:/TesLaTexdoc/p%201/src/a.tex");
  expect(relativeNameOf("D:/TesLaTexdoc/p1", "file:///D:/TesLaTexdoc/p1/src/a.tex")).toBe("src/a.tex");
  expect(relativeNameOf("D:/x", "file:///C:/other/a.tex")).toBe("C:/other/a.tex");
});

test("sync：首次 didOpen，文本变了 didChange 并递增版本，同一文本不再发", () => {
  const { transport, notes } = fake();
  let text = "a";
  const client = new LspClient(transport, () => "D:/p", () => text);
  client.sync("main.tex");
  text = "ab";
  client.sync("main.tex");
  client.sync("main.tex");
  expect(notes.map((n) => n.method)).toEqual(["textDocument/didOpen", "textDocument/didChange"]);
  expect(notes[0].params.textDocument.uri).toBe("file:///D:/p/main.tex");
  expect(notes[0].params.textDocument.languageId).toBe("latex");
  expect(notes[1].params.textDocument.version).toBe(2);
});

test("sync：没有服务器（hasLsp=false）或缓冲区不存在时不发通知", () => {
  const { transport, notes } = fake(false);
  const client = new LspClient(transport, () => "D:/p", () => undefined);
  client.sync("main.tex");
  expect(notes).toHaveLength(0);
});

test("closeUnder：对文件本身与子树 didClose 并忘掉版本，之后同步重新 didOpen", () => {
  const { transport, notes } = fake();
  const client = new LspClient(transport, () => "D:/p", (n) => n);
  client.sync("src/a.tex");
  client.sync("src/b.tex");
  client.sync("main.tex");
  const gone = client.closeUnder("src");
  expect(gone.sort()).toEqual(["src/a.tex", "src/b.tex"]);
  expect(notes.filter((n) => n.method === "textDocument/didClose")).toHaveLength(2);
  client.sync("src/a.tex");
  expect(notes[notes.length - 1].method).toBe("textDocument/didOpen");
});

test("ask：带 URI 与位置发请求，失败答 null", async () => {
  const { transport, asks } = fake();
  const client = new LspClient(transport, () => "D:/p", () => "");
  expect(await client.ask("textDocument/hover", "main.tex", { line: 3, column: 8 })).toBeNull();
  expect(asks[0]).toEqual({ method: "textDocument/hover", params: { textDocument: { uri: "file:///D:/p/main.tex" }, position: { line: 3, character: 8 } } });

  const bad: LspTransport = {
    hasLsp: true,
    lsp: async () => {
      throw new Error("no server");
    },
    lspNotify: () => {},
  };
  expect(await new LspClient(bad, () => "D:/p", () => "").ask("textDocument/hover", "main.tex", { line: 0, column: 0 })).toBeNull();
});
