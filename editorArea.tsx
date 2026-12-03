// 中间编辑区（文件标签 + 编辑器 + 问题面板）与右侧 PDF 面板（viewer 头 + 大纲 + WebView）。
// 只负责排版与转发：文本、诊断、回调都由 App 通过访问器传入，组件不读全局状态。

import { Text, View, WebView } from "nsh";
import {
  Button,
  Editor,
  ResizablePanel,
  Tab,
  Tabs,
  type EditorDecoration,
  type EditorDiagnostic,
  type EditorPosition,
  type EditorRange,
  type EditorRef,
} from "nsh/base";
import type { BuildInfo, OutlineEntry, Problem, Status } from "./types";
import { OutlinePanel, ProblemsPanel } from "./panels";

/** 空白占位（编辑器还没读出来 / viewer 还没地址时）。 */
export function Message(props: { text: string }) {
  return (
    <View class="flex-1 items-center justify-center p-6">
      <Text class="text-sm text-muted-foreground text-center">{props.text}</Text>
    </View>
  );
}

/** 编辑区：标签栏点开文件、× 关标签；下面是编辑器，底部挂问题面板。 */
export function EditorArea(props: {
  loaded: boolean;
  /** 编辑器读不出来时的占位文字（空串：仍在读取）。 */
  failText: string;
  tabs: () => string[];
  current: () => string;
  text: () => string;
  onChange: (e: { value: string }) => void;
  onSelectionChange: (e: { selections: { anchor: EditorPosition; head: EditorPosition }[] }) => void;
  diagnostics: () => EditorDiagnostic[];
  decorations: () => EditorDecoration[];
  onCompletionRequest: (e: { id: number; position: EditorPosition; query?: string; trigger?: string }) => void;
  onDefinitionRequest: (e: { id: number; position: EditorPosition; range: EditorRange; trigger: string }) => void;
  onHover: (e: { position: EditorPosition }) => void;
  onHoverEnd: () => void;
  onOpen: (name: string) => void;
  onClose: (name: string) => void;
  /** 编辑器实例交回 App（菜单插入、跳转都要用它）。 */
  setRef: (r: EditorRef | undefined) => void;
  problemsOpen: boolean;
  problems: () => Problem[];
  onJump: (p: Problem) => void;
}) {
  return (
    <ResizablePanel minSize={320} class="flex-col">
      <Tabs class="flex-row items-center border-b border-border bg-muted overflow-hidden" indicatorClass="bottom-0 h-[2px]">
        <Each of={props.tabs()} key="index">
          {(name) => (
            <Tab
              class={`flex-row items-center gap-1 px-3 py-1.5 ${props.current() === name() ? "bg-background" : ""}`}
              selected={props.current() === name()}
              onPress={() => props.onOpen(name())}
            >
              <Text class={`text-xs ${props.current() === name() ? "font-medium" : "text-muted-foreground"}`}>{name()}</Text>
              <Button class="rounded px-1 hover:bg-accent" onPress={() => props.onClose(name())} accessibilityLabel={`关闭 ${name()}`}>
                <Text class="text-xs text-muted-foreground">×</Text>
              </Button>
            </Tab>
          )}
        </Each>
      </Tabs>
      <If when={props.loaded} else={<Message text={props.failText || "正在读取…"} />}>
        <Editor
          ref={(r) => {
            props.setRef(r);
          }}
          defaultValue={props.text()}
          onChange={props.onChange}
          onSelectionChange={props.onSelectionChange}
          diagnostics={props.diagnostics()}
          decorations={props.decorations()}
          language="tex"
          completion
          completionTriggerCharacters={["\\", "{", "@"]}
          onCompletionRequest={props.onCompletionRequest}
          onDefinitionRequest={props.onDefinitionRequest}
          onHover={props.onHover}
          onHoverEnd={props.onHoverEnd}
          softWrap
          fontFamily="Cascadia Code, Consolas, monospace"
          fontSize={13}
          class="flex-1"
        />
      </If>
      <ProblemsPanel open={props.problemsOpen} items={props.problems} onJump={props.onJump} />
    </ResizablePanel>
  );
}

/** 右侧面板：viewer 头（页数 / 上次构建耗时）+ 大纲（可关）+ live PDF。 */
export function PdfPanel(props: {
  url: () => string;
  build: () => BuildInfo | null;
  status: () => Status;
  detail: () => string;
  outlineOpen: boolean;
  outlineItems: () => { e: OutlineEntry; depth: number }[];
  /** WebView 出错：交给 App 提示。 */
  onWebViewError: (message: string) => void;
}) {
  return (
    <ResizablePanel minSize={320} class="flex-col">
      <View class="flex-row items-center gap-2 border-b border-border bg-muted px-3 py-1">
        <Text class="text-xs text-muted-foreground">{props.url() ? "live viewer（进程内）" : "等待引擎给出 viewer 地址…"}</Text>
        <View class="flex-1" />
        <If when={props.build()}>
          {(b) => (
            <Text class="text-xs text-muted-foreground">
              {b().pages} 页 · 上次 {b().cold ? "冷编译" : "增量"} {Math.round(b().ms)} ms
            </Text>
          )}
        </If>
      </View>
      <OutlinePanel open={props.outlineOpen} items={props.outlineItems} />
      <If when={props.url()} else={<Message text={props.status() === "failed" || props.status() === "exited" ? props.detail() : "等待引擎给出 viewer 地址…"} />}>
        <WebView
          src={props.url()}
          class="flex-1"
          onError={(e) => props.onWebViewError(`WebView: ${e.message}${e.code ? ` (${e.code})` : ""}`)}
        />
      </If>
    </ResizablePanel>
  );
}
