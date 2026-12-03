// 跨模块共享的领域类型：引擎、文件树、问题、大纲、构建信息。
// UI 组件、协议映射、纯函数都从这里取，避免各自重复声明。

export type EngineName = "auto" | "pdflatex" | "xelatex";

export type Status = "starting" | "building" | "ok" | "errors" | "failed" | "exited";

/** 文件树的一项：`name` 是相对工作区的路径（子目录用 `/`），`dir` 文件夹，`depth` 第几层。 */
export type FileEntry = { name: string; editable: boolean; dir: boolean; depth: number };

export type Problem = { file: string; line: number; col: number; severity: string; message: string; range: [number, number] };

export type OutlineEntry = { t: string; p: number; l?: string; k?: OutlineEntry[] };

export type BuildInfo = { n: number; ms: number; sinceMs: number | null; pages: number; errors: number; cold: boolean; ran: number };
