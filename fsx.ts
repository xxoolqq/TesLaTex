// 文件系统小工具：路径整理、名字校验、递归复制/删除、去重命名。
// 不依赖 nsh 的 UI 与任何全局状态：调用方把绝对目录当参数传进来，方便单测。

import fs from "fs/promises";
import path from "path";

/** 统一成正斜杠的绝对路径；去掉盘符前多余的斜杠与末尾斜杠。 */
export const normPath = (p: string) =>
  p.replace(/\\/g, "/").replace(/^\/([A-Za-z]:\/)/, "$1").replace(/\/+$/, "");

/** 完整路径 → { dir, name }。盘符根目录要保留斜杠（"D:/"）：单独的 "D:" 在 Windows 上是「D 盘的当前目录」，
 *  不是根目录——曾让存在 D:\ 根下的文件读不到、文件树为空。 */
export const splitPath = (full: string): { dir: string; name: string } => {
  const i = full.lastIndexOf("/");
  const dir = i > 0 ? full.slice(0, i) : "";
  return { dir: /^[A-Za-z]:$/.test(dir) ? `${dir}/` : dir, name: full.slice(i + 1) };
};

/** Windows 文件名 / 文件夹名规则：非空，且不含 \ / : * ? " < > | */
export const validName = (n: string) => n.trim() !== "" && !/[\\/:*?"<>|]/.test(n);

/** 小写扩展名（带点）；没有扩展名返回 ""。 */
export const ext = (name: string) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i).toLowerCase();
};

/** 工作区相对路径拼接："src" + "a.tex" → "src/a.tex"；根目录（""）→ "a.tex"。 */
export const joinRel = (rel: string, name: string) => (rel ? `${rel}/${name}` : name);

/** 从一列 .tex/.ltx 名字里挑编译入口：main.tex 优先，否则第一个（列表须已排序）。空列表给 ""。 */
export const pickMain = (names: string[], main = "main.tex"): string => (names.includes(main) ? main : (names[0] ?? ""));

export const exists = async (p: string): Promise<boolean> => {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
};

/** 递归删除（NSH 的 fs/promises 只有 unlink/rmdir，没有递归的 rm）：文件夹自己往下走。 */
export const removeTree = async (p: string): Promise<void> => {
  if (!(await fs.stat(p)).isDirectory()) {
    await fs.unlink(p);
    return;
  }
  for (const d of await fs.readdir(p, { withFileTypes: true })) await removeTree(path.join(p, d.name));
  await fs.rmdir(p);
};

/** 递归复制文件或整个文件夹。 */
export const copyTree = async (src: string, dst: string): Promise<void> => {
  if (!(await fs.stat(src)).isDirectory()) {
    await fs.writeFile(dst, await fs.readFile(src));
    return;
  }
  await fs.mkdir(dst);
  for (const d of await fs.readdir(src, { withFileTypes: true })) await copyTree(path.join(src, d.name), path.join(dst, d.name));
};

/** 目录里没有 base+ext 就用它，否则按 base-1、base-2… 顺延。`dir` 是绝对路径。 */
export const uniqueName = async (dir: string, base: string, extName: string): Promise<string> => {
  if (!(await exists(path.join(dir, `${base}${extName}`)))) return `${base}${extName}`;
  let n = 1;
  while (await exists(path.join(dir, `${base}-${n}${extName}`))) n++;
  return `${base}-${n}${extName}`;
};
