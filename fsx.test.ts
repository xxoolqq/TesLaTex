// fsx 的纯路径函数（不碰磁盘）：路径整理、拆分、名字校验、扩展名、相对路径拼接。
import { expect, test } from "nsh/test";
import { ext, joinRel, normPath, pickMain, splitPath, validName } from "./fsx";

test("normPath：反斜杠转正斜杠，去掉盘符前多余斜杠与末尾斜杠", () => {
  expect(normPath("D:\\TesLaTexdoc\\proj\\")).toBe("D:/TesLaTexdoc/proj");
  expect(normPath("/D:/a/b")).toBe("D:/a/b");
  expect(normPath("C:/x//")).toBe("C:/x");
});

test("splitPath：分出目录与名字，盘符根保留斜杠", () => {
  expect(splitPath("D:/proj/main.tex")).toEqual({ dir: "D:/proj", name: "main.tex" });
  expect(splitPath("D:/main.tex")).toEqual({ dir: "D:/", name: "main.tex" });
});

test("validName：非空且不含 Windows 非法字符", () => {
  expect(validName("main.tex")).toBe(true);
  expect(validName("  ")).toBe(false);
  expect(validName("a/b")).toBe(false);
  expect(validName("a?b")).toBe(false);
});

test("ext：小写扩展名（带点），没有则为空串", () => {
  expect(ext("Main.TEX")).toBe(".tex");
  expect(ext("Makefile")).toBe("");
});

test("joinRel：根目录与子目录的相对路径拼接", () => {
  expect(joinRel("", "a.tex")).toBe("a.tex");
  expect(joinRel("src", "a.tex")).toBe("src/a.tex");
});

test("pickMain：main.tex 优先，否则第一个；空列表给空串", () => {
  expect(pickMain(["a.tex", "main.tex"])).toBe("main.tex");
  expect(pickMain(["untitled-1.tex"])).toBe("untitled-1.tex");
  expect(pickMain([])).toBe("");
});
