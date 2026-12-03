import { expect, open, test } from "nsh/test";

// 冒烟测试：界面骨架能渲染。
// 有桌面宿主时左栏标出正在编辑的文件；测试运行器没有宿主（process.dataDir 为 null），
// 则应显示明确的失败提示，而不是白屏。
test("renders the shell, or explains why it cannot start", async () => {
  const app = await open("./App.tsx");
  const texts = app.texts();
  expect(texts.some((t) => t.includes("main.tex") || t.includes("无法启动"))).toBe(true);
});
