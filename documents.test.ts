// 编辑器缓冲：文件名换算与重命名时键的迁移。
import { expect, test } from "nsh/test";
import { Buffers, remapName } from "./documents";

test("remapName：重命名文件只换它自己，重命名文件夹连带子树", () => {
  expect(remapName("a.tex", "b.tex", "a.tex")).toBe("b.tex");
  expect(remapName("a.tex", "b.tex", "a.tex.bak")).toBe("a.tex.bak");
  expect(remapName("src", "lib", "src/a.tex")).toBe("lib/a.tex");
  expect(remapName("src", "lib", "srcx/a.tex")).toBe("srcx/a.tex");
  expect(remapName("src", "lib", "main.tex")).toBe("main.tex");
});

test("Buffers.rename：键跟着换、文本保留，返回受影响的旧名", () => {
  const b = new Buffers();
  b.set("src/a.tex", "A");
  b.set("src/b.tex", "B");
  b.set("main.tex", "M");
  const affected = b.rename("src", "lib");
  expect(affected.sort()).toEqual(["src/a.tex", "src/b.tex"]);
  expect(b.get("lib/a.tex")).toBe("A");
  expect(b.get("lib/b.tex")).toBe("B");
  expect(b.get("src/a.tex")).toBeUndefined();
  expect(b.get("main.tex")).toBe("M");
  expect(b.keys().sort()).toEqual(["lib/a.tex", "lib/b.tex", "main.tex"]);
});

test("Buffers：has/get/set/delete/clear/entries", () => {
  const b = new Buffers();
  expect(b.has("a")).toBe(false);
  b.set("a", "1");
  expect(b.has("a")).toBe(true);
  expect(b.get("a")).toBe("1");
  expect(b.entries()).toEqual([["a", "1"]]);
  b.delete("a");
  expect(b.has("a")).toBe(false);
  b.set("c", "2");
  b.clear();
  expect(b.keys()).toEqual([]);
});
