// 应用设置：<数据目录>/.settings.json 的读写与默认值。
// 只管文件和字段校验；什么时候读、读到哪个 signal 由 App 决定。

import fs from "fs/promises";
import path from "path";
import { normPath } from "./fsx";
import type { EngineName } from "./types";

export const SETTINGS_FILE = ".settings.json";

/** 默认项目位置：固定的 D:\TesLaTexdoc（新装也能直接用）。不用 os.homedir()：宿主要
 *  `capabilities.homeDir` 才给主目录，没有时它会报错，曾让新装应用的「保存位置」为空。 */
export const defaultProjectRoot = (): string => "D:/TesLaTexdoc";

export type Settings = { engine: EngineName; projectRoot: string };

const ENGINES: readonly EngineName[] = ["auto", "pdflatex", "xelatex"];

/** 读设置：文件缺失或字段不合法时用默认值（第一次运行、手改坏了都不至于起不来）。 */
export async function loadSettings(appDataDir: string): Promise<Settings> {
  let raw: { engine?: unknown; projectRoot?: unknown } = {};
  try {
    raw = JSON.parse(await fs.readFile(path.join(appDataDir, SETTINGS_FILE), "utf8")) as typeof raw;
  } catch {
    /* 第一次运行：还没有设置文件，用默认值 */
  }
  const engine = ENGINES.includes(raw.engine as EngineName) ? (raw.engine as EngineName) : "xelatex";
  const projectRoot = typeof raw.projectRoot === "string" && raw.projectRoot ? normPath(raw.projectRoot) : defaultProjectRoot();
  return { engine, projectRoot };
}

/** 写设置（缩进 2，方便用户手改）。失败抛给调用方，由它决定怎么提示。 */
export async function writeSettings(appDataDir: string, s: Settings): Promise<void> {
  await fs.writeFile(path.join(appDataDir, SETTINGS_FILE), JSON.stringify({ engine: s.engine, projectRoot: s.projectRoot }, null, 2));
}
